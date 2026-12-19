import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const extension = path.join(root, 'extension');
const manifest = JSON.parse(fs.readFileSync(path.join(extension, 'manifest.json'), 'utf8'));
const background = fs.readFileSync(path.join(extension, 'background.js'), 'utf8');

function fail(message) {
  console.error('FAIL:', message);
  process.exitCode = 1;
}

function pass(message) {
  console.log('PASS:', message);
}

function readArrayDeclaration(name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = background.match(new RegExp('const ' + escaped + ' = \\[([\\s\\S]*?)\\];'));
  if (!match) {
    fail('background.js declaration missing: ' + name);
    return [];
  }
  return [...match[1].matchAll(/['"]([^'"]+\.js)['"]/g)].map(item => item[1]);
}

const manifestEntries = manifest.content_scripts || [];
const passiveMultiVerseEntry = manifestEntries.length === 1 ? manifestEntries[0] : null;
const expectedPassiveMultiVerseEntry = {
  matches:[
    'https://www.blueletterbible.org/tools/MultiVerse.cfm*',
    'https://blueletterbible.org/tools/MultiVerse.cfm*'
  ],
  js:['multiverse-tool-view.js', 'multiverse-default-tool-view-entry.js'],
  run_at:'document_start'
};
if (!passiveMultiVerseEntry ||
    JSON.stringify(passiveMultiVerseEntry.matches || []) !== JSON.stringify(expectedPassiveMultiVerseEntry.matches) ||
    JSON.stringify(passiveMultiVerseEntry.js || []) !== JSON.stringify(expectedPassiveMultiVerseEntry.js) ||
    passiveMultiVerseEntry.run_at !== expectedPassiveMultiVerseEntry.run_at) {
  fail('manifest must contain only the exact passive MultiVerse Tool View entry; the full bundle must be runtime-registered');
} else {
  pass('manifest contains only the exact passive MultiVerse Tool View entry');
}
if (!(manifest.host_permissions || []).includes('file:///*')) {
  fail('manifest must declare file-scheme host access for dynamic local-file registration');
} else {
  pass('manifest declares file-scheme host access for local-file registration');
}

const expectedRuntimeFiles = [
  'regex-patterns.js',
  'kjv-corpus-word-index.js',
  'books.js',
  'book-aliases.js',
  'reference-core.js',
  'source-page-collector-sites.js',
  'kings-bible-collector.js',
  'webster-collector.js',
  'source-page-collector.js',
  'source-bible-redirect.js',
  'multiverse-copy.js',
  'study-reference-capture.js',
  'criteria-search-navigation.js',
  'blb-auto-hyperlinker.js',
  'blb-passive-new-tab-targets.js',
  'blb-draggable-button.js',
  'blb-parse-popup.js',
  'blb-verse-link-navigation.js',
  'blb-page-selection-button.js',
  'multiverse-handoff.js',
  'multiverse-tool-view.js',
  'content.js'
];
const runtimeFiles = readArrayDeclaration('BLB_CONTENT_SCRIPT_FILES');
const scriptTaggerFiles = readArrayDeclaration('SCRIPT_TAGGER_CONTENT_SCRIPT_FILES');
const bibleRefFiles = readArrayDeclaration('BIBLEREF_RANGE_CONTENT_SCRIPT_FILES');

function assertUnique(label, files) {
  const duplicates = files.filter((file, index) => files.indexOf(file) !== index);
  if (duplicates.length) fail(label + ' contains duplicate files: ' + [...new Set(duplicates)].join(', '));
  else pass(label + ' contains no duplicate file entries');
}

assertUnique('runtime bundle', runtimeFiles);

if (runtimeFiles.length !== 22) fail('runtime bundle expected 22 files; found ' + runtimeFiles.length);
else pass('runtime bundle contains 22 files');

if (JSON.stringify(expectedRuntimeFiles) !== JSON.stringify(runtimeFiles)) {
  fail('runtime bundle differs from the approved 22-file dependency order');
} else {
  pass('runtime bundle matches the approved 22-file dependency order');
}

for (const file of [...runtimeFiles, ...scriptTaggerFiles, ...bibleRefFiles, ...manifestEntries.flatMap(entry => entry.js || []), 'redirect-christianity-main-world.js']) {
  if (!fs.existsSync(path.join(extension, file))) fail('referenced content-script file missing: ' + file);
}
if (process.exitCode !== 1) pass('all bundle and redirect script files exist');

if (scriptTaggerFiles.length !== 1 || scriptTaggerFiles[0] !== 'redirect-scripttagger.js') {
  fail('ScriptTagger redirect must remain a separately declared single-file bundle');
} else pass('ScriptTagger redirect remains a separate single-file bundle');

if (bibleRefFiles.length !== 1 || bibleRefFiles[0] !== 'redirect-bibleref-ranges.js') {
  fail('BibleRef range redirect must remain a separately declared single-file bundle');
} else pass('BibleRef range redirect remains a separate single-file bundle');

const runtimeRegistrationStart = background.indexOf('async function registerRuntimeContentScriptForPattern(');
const runtimeRegistrationEnd = background.indexOf('\nasync function ensureRuntimeContentScriptRegistered(', runtimeRegistrationStart);
const runtimeRegistration = runtimeRegistrationStart >= 0 && runtimeRegistrationEnd > runtimeRegistrationStart
  ? background.slice(runtimeRegistrationStart, runtimeRegistrationEnd)
  : '';
if (!runtimeRegistration.includes("runAt:'document_start'") || !runtimeRegistration.includes('persistAcrossSessions:true')) {
  fail('runtime bundle registration must preserve document_start and cross-session persistence');
} else {
  pass('runtime bundle registration preserves document_start and cross-session persistence');
}

const localRegistrationStart = background.indexOf('async function reconcileLocalFileContentScriptRegistration(');
const localRegistrationEnd = background.indexOf('\nasync function reconcileRuntimeContentScriptRegistrationsNow', localRegistrationStart);
const localRegistration = localRegistrationStart >= 0 && localRegistrationEnd > localRegistrationStart
  ? background.slice(localRegistrationStart, localRegistrationEnd)
  : '';
if (!localRegistration.includes('LOCAL_FILE_CONTENT_SCRIPT_PATTERNS')
    || !localRegistration.includes('isLocalFileSchemeAccessAllowed()')
    || !localRegistration.includes('persistAcrossSessions:true')) {
  fail('local-file registration must honor file access and persist across sessions');
} else {
  pass('local-file registration honors file access and persists across sessions');
}

const selectorStart = background.indexOf('function contentScriptFilesForTab(');
const selectorEnd = background.indexOf('\nfunction isHttpPageUrl(', selectorStart);
const selector = selectorStart >= 0 && selectorEnd > selectorStart
  ? background.slice(selectorStart, selectorEnd)
  : '';
if (!selector) {
  fail('could not inspect contentScriptFilesForTab()');
} else {
  for (const invariant of [
    'isSensitiveSiteUrl(tab?.url || \'\')',
    'const needsFullBundle = explicitSiteFeature || (redirectEnabled && isRedirectHostname(hostname))',
    'if (redirectEnabled) return [...SCRIPT_TAGGER_CONTENT_SCRIPT_FILES, ...BIBLEREF_RANGE_CONTENT_SCRIPT_FILES]',
    'return []'
  ]) {
    if (!selector.includes(invariant)) fail('contentScriptFilesForTab() invariant missing: ' + invariant);
  }
  if (!process.exitCode) pass('dynamic selector retains sensitive-site exclusion and redirect-only routing');
}

const registrationStart = background.indexOf('async function registerRuntimeContentScriptForPattern(');
const registrationEnd = background.indexOf('\nasync function ensureRuntimeContentScriptRegistered(', registrationStart);
const registration = registrationStart >= 0 && registrationEnd > registrationStart
  ? background.slice(registrationStart, registrationEnd)
  : '';
if (!registration.includes("const mainWorldFiles = ['redirect-christianity-main-world.js']") ||
    !registration.includes("world:'MAIN'")) {
  fail('conditional Christianity MAIN-world guard registration was not found');
} else {
  pass('conditional Christianity MAIN-world guard remains separately registered');
}

if (process.exitCode) process.exit(1);
console.log('Content-script bundle audit passed.');
