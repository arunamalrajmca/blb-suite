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

const manifestBundles = (manifest.content_scripts || []).map(entry => entry.js || []);
if (manifestBundles.length !== 1) {
  fail('expected exactly one declarative content-script bundle; found ' + manifestBundles.length);
}

const manifestFiles = manifestBundles.flat();
const runtimeFiles = readArrayDeclaration('BLB_CONTENT_SCRIPT_FILES');
const scriptTaggerFiles = readArrayDeclaration('SCRIPT_TAGGER_CONTENT_SCRIPT_FILES');
const bibleRefFiles = readArrayDeclaration('BIBLEREF_RANGE_CONTENT_SCRIPT_FILES');

function assertUnique(label, files) {
  const duplicates = files.filter((file, index) => files.indexOf(file) !== index);
  if (duplicates.length) fail(label + ' contains duplicate files: ' + [...new Set(duplicates)].join(', '));
  else pass(label + ' contains no duplicate file entries');
}

assertUnique('manifest bundle', manifestFiles);
assertUnique('runtime bundle', runtimeFiles);

if (manifestFiles.length !== 22) fail('manifest bundle expected 22 files; found ' + manifestFiles.length);
else pass('manifest bundle contains 22 files');

if (runtimeFiles.length !== 22) fail('runtime bundle expected 22 files; found ' + runtimeFiles.length);
else pass('runtime bundle contains 22 files');

if (JSON.stringify(manifestFiles) !== JSON.stringify(runtimeFiles)) {
  fail('manifest and runtime-injected bundle lists differ or are ordered differently');
} else {
  pass('manifest and runtime-injected bundle lists match exactly and preserve execution order');
}

for (const file of [...manifestFiles, ...scriptTaggerFiles, ...bibleRefFiles, 'redirect-christianity-main-world.js']) {
  if (!fs.existsSync(path.join(extension, file))) fail('referenced content-script file missing: ' + file);
}
if (process.exitCode !== 1) pass('all bundle and redirect script files exist');

if (scriptTaggerFiles.length !== 1 || scriptTaggerFiles[0] !== 'redirect-scripttagger.js') {
  fail('ScriptTagger redirect must remain a separately declared single-file bundle');
} else pass('ScriptTagger redirect remains a separate single-file bundle');

if (bibleRefFiles.length !== 1 || bibleRefFiles[0] !== 'redirect-bibleref-ranges.js') {
  fail('BibleRef range redirect must remain a separately declared single-file bundle');
} else pass('BibleRef range redirect remains a separate single-file bundle');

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
