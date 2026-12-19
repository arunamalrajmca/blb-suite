const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const root = path.resolve(__dirname, '..');
const ext = path.join(root, 'extension');
const manifestPath = path.join(ext, 'manifest.json');
const packagePath = path.join(root, 'package.json');

const gzipGeneratorPath = path.join(root, 'scripts', 'generate-kjv-gzip-assets.cjs');
if (!fs.existsSync(gzipGeneratorPath)) {
  fail('KJV compressed-data generator missing');
} else {
  const generated = cp.spawnSync(process.execPath, [gzipGeneratorPath, ext], { encoding: 'utf8' });
  if (generated.status !== 0) fail('KJV compressed-data generation failed\n' + generated.stderr);
  else pass('compressed KJV search assets generated and validated');
}

function fail(msg) { console.error('FAIL:', msg); process.exitCode = 1; }
function pass(msg) { console.log('PASS:', msg); }

if (!fs.existsSync(manifestPath)) {
  fail('extension/manifest.json missing');
} else {
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const version = m.version;
  if (!version) fail('manifest version missing'); else pass(`manifest version ${version}`);

  if (!fs.existsSync(packagePath)) {
    fail('package.json missing');
  } else {
    const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    if (pkg.version !== version) fail(`package.json version ${pkg.version} != manifest ${version}`);
    else pass(`package.json version matches manifest ${version}`);
  }

  if (!(m.permissions || []).includes('tabs')) fail('tabs permission missing');
  else pass('tabs permission present');

  // Broad website access remains optional. BLB is required, and file-scheme
  // host access is declared so local PDF/HTML scripts can be registered only
  // when the user-controlled "Allow access to file URLs" setting is enabled.
  const hosts = m.host_permissions || [];
  if (hosts.includes('http://*/*') || hosts.includes('https://*/*')) {
    fail('broad wildcard host access must remain optional');
  } else if (!hosts.includes('https://www.blueletterbible.org/*')) {
    fail('required Blue Letter Bible host permission missing');
  } else if (!hosts.includes('file:///*')) {
    fail('file-scheme host permission missing for dynamic local-file registration');
  } else {
    pass('required host access is limited to BLB and gated local-file access');
  }

  const passiveMultiVerseEntries = m.content_scripts || [];
  const passiveMultiVerseEntry = passiveMultiVerseEntries.length === 1 ? passiveMultiVerseEntries[0] : null;
  if (!passiveMultiVerseEntry ||
      JSON.stringify(passiveMultiVerseEntry.matches || []) !== JSON.stringify([
        'https://www.blueletterbible.org/tools/MultiVerse.cfm*',
        'https://blueletterbible.org/tools/MultiVerse.cfm*'
      ]) ||
      JSON.stringify(passiveMultiVerseEntry.js || []) !== JSON.stringify([
        'multiverse-tool-view.js',
        'multiverse-default-tool-view-entry.js'
      ]) ||
      passiveMultiVerseEntry.run_at !== 'document_start' ||
      !Array.isArray(passiveMultiVerseEntry.exclude_matches) ||
      passiveMultiVerseEntry.exclude_matches.length === 0 ||
      passiveMultiVerseEntry.exclude_matches.length > 1000 ||
      !passiveMultiVerseEntry.exclude_matches.includes('https://*.blueletterbible.org/tools/MultiVerse.cfm*=tax') ||
      !passiveMultiVerseEntry.exclude_matches.includes('https://*.blueletterbible.org/tools/MultiVerse.cfm*=medical-*') ||
      !passiveMultiVerseEntry.exclude_matches.includes('https://*.blueletterbible.org/tools/MultiVerse.cfm*tamil*') ||
      passiveMultiVerseEntry.exclude_matches.includes('https://*.blueletterbible.org/tools/MultiVerse.cfm*tax*')) {
    fail('manifest must retain the minimal passive MultiVerse entry with bounded sensitive-query exclusions');
  } else {
    pass('manifest retains the minimal passive MultiVerse entry with sensitive-query exclusions');
  }

  const optionalHosts = m.optional_host_permissions || [];
  for (const pattern of ['http://*/*', 'https://*/*']) {
    if (optionalHosts.includes(pattern)) pass(`optional host permission present: ${pattern}`);
    else fail(`optional host permission missing: ${pattern}`);
  }

  const matches = (m.content_scripts || []).flatMap(x => x.matches || []);
  if (matches.some(x => x === 'http://*/*' || x === 'https://*/*')) {
    fail('broad wildcard content-script matches must not bypass the optional-site access model');
  } else {
    pass('no broad wildcard declarative content-script matches');
  }
}

const jsFiles = [];
function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p);
    else if (p.endsWith('.js')) jsFiles.push(p);
  }
}
walk(ext);

for (const file of jsFiles) {
  const r = cp.spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (r.status !== 0) fail('syntax: ' + path.relative(root, file) + '\n' + r.stderr);
}
if (!process.exitCode) pass(jsFiles.length + ' JavaScript files parse successfully');

const source = jsFiles.map(f => fs.readFileSync(f, 'utf8')).join('\n');
for (const s of ['chrome.permissions.request', 'chrome.permissions.contains', 'chrome.permissions.onAdded', 'chrome.permissions.onRemoved', 'chrome.scripting.executeScript']) {
  const present = s === 'chrome.permissions.onAdded' || s === 'chrome.permissions.onRemoved'
    ? source.includes('chrome.permissions?.' + s.split('.').at(-1) + '?.addListener') || source.includes(s + '.addListener')
    : source.includes(s);
  if (present) pass('architecture API present: ' + s);
  else fail('architecture API missing: ' + s);
}


// User-guide assets and popup entry point must stay HTML-only; the retired PDF
// must not return through a stale popup link or regression fixture.
const popupPath = path.join(ext, 'popup.html');
const guidePath = path.join(ext, 'Tutorial.html');
const guidePdfPath = path.join(ext, 'Tutorial.pdf');
if (!fs.existsSync(guidePath)) fail('Tutorial.html missing');
else pass('HTML user guide present');
if (fs.existsSync(guidePdfPath)) fail('retired extension/Tutorial.pdf must not be packaged');
else pass('retired Tutorial.pdf absent');
if (fs.existsSync(popupPath)) {
  const popup = fs.readFileSync(popupPath, 'utf8');
  const popupScript = fs.readFileSync(path.join(ext, 'popup.js'), 'utf8');
  if (!popup.includes('id="extensionVersion"') || !popup.includes('KJV Scripture Tools')) fail('popup must show the extension version below KJV Scripture Tools');
  else pass('popup version link is present below KJV Scripture Tools');
  if (/Feature Guide|guidePdf|Tutorial\.pdf/i.test(popup + '\n' + popupScript)) fail('retired PDF guide UI/code reference remains');
  else pass('no retired PDF guide UI/code references');
}

const { runValidationTests } = require('./run-validation-tests');
runValidationTests({ root, fail, pass });
