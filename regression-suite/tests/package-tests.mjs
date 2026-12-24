export function registerPackageTests(context) {
  const { test, section, read, loadPure, fixture, expectedVersion, ROOT, assert, fs, path, vm, bg, content } = context;
section('package');
// Manifest/package invariants.
test('manifest JSON + MV3 + version', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.equal(m.manifest_version, 3);
  assert.equal(m.version, expectedVersion);
  assert.equal(m.background?.service_worker, 'background.js');
});
const readRuntimeContentScriptFiles = () => {
  const background = read('background.js');
  const start = background.indexOf('const BLB_CONTENT_SCRIPT_FILES = [');
  const end = background.indexOf('\n];', start);
  assert(start >= 0 && end > start, 'runtime content-script list missing');
  return [...background.slice(start, end).matchAll(/'([^']+\.js)'/g)].map(match => match[1]);
};
test('required HTTP/HTTPS host permissions', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.host_permissions.filter(host => host.startsWith('http://') || host.startsWith('https://')),
    ['https://www.blueletterbible.org/*','https://blueletterbible.org/*']);
  assert(m.host_permissions.includes('file:///*'), 'file-scheme host permission must support dynamic local-file registration');
  assert(!m.host_permissions.includes('https://chatgpt.com/*'), 'ChatGPT access must not be required at install time');
});
test('content-script coverage includes BLB and PDF-only local runtime patterns', () => {
  const m = JSON.parse(read('manifest.json'));
  const background = read('background.js');
  const pdfHelpers = read('pdf-background-helpers.js');
  const localStart = background.indexOf('const LOCAL_FILE_CONTENT_SCRIPT_PATTERNS = Object.freeze([');
  const localEnd = background.indexOf(']);', localStart);
  assert(localStart >= 0 && localEnd > localStart, 'local-file runtime match patterns missing');
  const localMatches = [...background.slice(localStart, localEnd).matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(localMatches, ['file:///*.pdf']);
  const localUrlStart = pdfHelpers.indexOf('function isSupportedLocalFileUrl(url) {');
  const localUrlEnd = pdfHelpers.indexOf('\n    }', localUrlStart);
  const localUrlCheck = pdfHelpers.slice(localUrlStart, localUrlEnd);
  assert(localUrlCheck.includes('\\.pdf') && !/html|htm/i.test(localUrlCheck), 'local content-script eligibility must remain PDF-only');
  assert(background.includes('BLB_RUNTIME_CONTENT_SCRIPT_PATTERNS'), 'BLB HTTPS origins must use runtime registration');
  assert.deepEqual((m.content_scripts || []).map(entry => ({
    matches: entry.matches, js: entry.js, run_at: entry.run_at
  })), [{
    matches: [
      'https://www.blueletterbible.org/tools/MultiVerse.cfm*',
      'https://blueletterbible.org/tools/MultiVerse.cfm*'
    ],
    js: ['multiverse-tool-view.js', 'multiverse-default-tool-view-entry.js'],
    run_at: 'document_start'
  }], 'manifest may retain only the passive exact-route MultiVerse entry, never the full bundle');
  assert(m.host_permissions.includes('file:///*'), 'file-scheme permission must be declared for dynamic local-file registration');
});
test('page-selection module load order is explicit in runtime injection', () => {
  const scripts = readRuntimeContentScriptFiles();
  assert(scripts.includes('blb-page-selection-button.js'), 'page-selection module missing from runtime script list');
  assert(scripts.indexOf('blb-page-selection-button.js') < scripts.indexOf('content.js'), 'page-selection module must load before content.js');
  assert(read('blb-page-selection-button.js').includes('global.BLBPageSelectionButtonModule = { initialize }'), 'page-selection module registration missing');
});

test('MultiVerse hand-off module loads before content and retains pending-reference safeguards', () => {
  const scripts = readRuntimeContentScriptFiles();
  assert(scripts.includes('multiverse-handoff.js'), 'MultiVerse hand-off module missing from runtime script list');
  assert(scripts.indexOf('multiverse-handoff.js') < scripts.indexOf('content.js'), 'MultiVerse hand-off must load before content.js');
  const handoff = read('multiverse-handoff.js');
  assert(handoff.includes('global.BLBMultiVerseHandoffModule = { initialize }'), 'MultiVerse hand-off module registration missing');
  assert(handoff.includes('blbSuiteGetPendingMultiVerseRefs') && handoff.includes('blbSuiteConsumePendingMultiVerseRefs'), 'pending MultiVerse reference hand-off is incomplete');
  assert(handoff.includes('blbSuiteMultiVersePending') && handoff.includes('waitForExpectedMultiVerseResults'), 'MultiVerse page must remain hidden until expected results are visible');
});

test('source Bible redirect module loads before content and preserves explicit dependencies', () => {
  const scripts = readRuntimeContentScriptFiles();
  assert(scripts.includes('source-bible-redirect.js'), 'source Bible redirect module missing from runtime script list');
  assert(scripts.indexOf('source-bible-redirect.js') < scripts.indexOf('content.js'), 'source Bible redirect module must load before content.js');
  const module = read('source-bible-redirect.js');
  assert(module.includes('global.BLBSourceBibleRedirectModule = { initialize }'), 'source Bible redirect module registration missing');
  for (const dependency of ['parseChristianityBibleLink', 'validateSourceBibleReference', 'parseRef', 'decodeSafe', 'blbUrl', 'openBlbDestinationFromContent']) {
    assert(module.includes(dependency), 'source Bible redirect dependency missing: ' + dependency);
  }
});

test('manifest-referenced files exist', () => {
  const m = JSON.parse(read('manifest.json'));
  const refs = [m.background?.service_worker, m.options_page, ...readRuntimeContentScriptFiles(), ...(m.content_scripts || []).flatMap(entry => entry.js || []), ...Object.values(m.icons||{}), m.action?.default_popup].filter(Boolean);
  for (const f of refs) assert(fs.existsSync(path.join(ROOT,f)), `missing ${f}`);
});
test('no optional host-permission regression', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.optional_host_permissions, ['http://*/*','https://*/*']);
});

test('Rediscover, Sagacity, and TSK use the existing nested-page MultiVerse collector', () => {
  const collector = read('source-page-collector.js');
  const registry = read('source-page-collector-sites.js');
  assert(/"rediscover\.bible"\s*:\s*\{\s*id:\s*"rediscover"/.test(registry));
  assert(/"sagacityweb\.com"\s*:\s*\{\s*id:\s*"sagacity"/.test(registry));
  assert(/"thetreasuryofscriptureknowledge\.com"\s*:\s*\{\s*id:\s*"treasury"/.test(registry));
  assert(/"thekingsbible\.com"\s*:\s*\{\s*collectorModule:\s*"kings-bible"/.test(registry));
  assert(/"webstersdictionary1828\.com"\s*:\s*\{\s*collectorModule:\s*"webster"/.test(registry));
  assert(read('kings-bible-collector.js').includes('kingsBibleCollectorConfig?.collectorModule === "kings-bible"'));
  const websterCollector = read('webster-collector.js');
  assert(websterCollector.includes('websterCollectorConfig?.collectorModule === "webster"'));
  assert(websterCollector.includes('if (isWebsterHomepage()) return;'),
    'specialized Webster collector must obey the universal homepage exclusion');
  assert(collector.includes('BLBSourcePageCollectorSites?.[host]?.id'), 'collector must use the shared site registry metadata');
  assert(collector.includes('if (sourceSite && !isSourceHomepage)'), 'every source-page homepage must be excluded by the shared rule');
  assert(!collector.includes('showOnHomepage'), 'source-page homepage behavior must not be overridden per host');
  assert(!registry.includes('showOnHomepage'), 'the source-page registry must not opt any homepage into button display');
  assert(registry.includes('"bibleproject.com": { id:"bibleproject" }'), 'BibleProject must use the same universal homepage exclusion');
  assert(collector.includes('document.querySelectorAll("a[href]")'));
  assert(collector.includes('if (sourceSite === "sagacity")'), 'Sagacity links must prefer the linked BLB citation over malformed/nested captions');
  assert(collector.includes('targetUrl.searchParams.get("Criteria")'), 'Sagacity links must recover the full citation from BLB Criteria');
  assert(collector.includes('targetHost === "blueletterbible.org"'), 'Criteria extraction must be restricted to BLB links');
  assert(collector.includes('/^\\/search\\/preSearch\\.cfm$/i.test(targetUrl.pathname)'), 'Criteria extraction must be limited to the BLB preSearch endpoint');
  assert(collector.includes('String(targetUrl.searchParams.get("Criteria") || "").replace(/\\+/g, " ")'), 'plus signs in BLB Criteria must decode to spaces');
  const background = read('background.js');
  assert(background.includes("'source-page-collector-sites.js'"), 'background must import the shared collector registry');
  assert(background.includes('BLBSourcePageCollectorSites || {}'), 'runtime injection must consult the shared collector registry');
  assert(background.includes('collectorConfig?.mainWorldClickGuard === true'), 'optional MAIN-world click guards must come from shared registry metadata');
});

test('PDF preference keys and core injection are consistent across popup and background', () => {
  const background = read('background.js');
  const pdfHelpers = read('pdf-background-helpers.js');
  const popup = read('popup.js');
  assert(pdfHelpers.includes("if (/^https?:/i.test(raw) && looksPdf)"),
    'background PDF helper must classify hosted PDFs with the same synthetic key as popup.js');
  assert(background.includes('const primaryFiles = files.filter(file => !optionalRedirectFiles.includes(file));'),
    'optional redirect scripts must be separated from the core content bundle');
  assert(background.includes('await injectOptionalRedirectFiles();'),
    'optional redirect scripts must be attempted independently after core activation');
  assert(popup.includes('urlLooksPdf || titleLooksPdf'),
    'popup hosted-PDF classification remains the shared preference contract');
  assert(popup.includes('if (!isBlbSite && !isPdfContext && currentSiteOrigin)'),
    'PDF settings must not require host permissions for the underlying PDF server');
  assert(!background.includes("documentUrlPatterns:['file:///*.pdf']"),
    'PDF selection menu must support browser-managed remote PDF viewer URLs');
});

test('GitHub is a sensitive destination and must never receive runtime scripts', () => {
  const shared = read('regex-patterns.js');
  assert(shared.includes("'github.com'"), 'GitHub must be in the centralized sensitive-site domain suffix policy');
  const background = read('background.js');
  assert(background.includes("if (isSensitiveSiteUrl(tab?.url || '')) return [];"), 'sensitive destinations must be rejected before runtime script selection');
});

test('Rediscover, Sagacity, and TSK use optional access and dynamic injection only', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual((m.content_scripts || []).map(entry => entry.matches || []).flat(), [
    'https://www.blueletterbible.org/tools/MultiVerse.cfm*',
    'https://blueletterbible.org/tools/MultiVerse.cfm*'
  ], 'configured source sites must use runtime registration; only the passive MultiVerse route is declarative');
  for (const host of ['rediscover.bible','www.rediscover.bible','sagacityweb.com','www.sagacityweb.com','thetreasuryofscriptureknowledge.com','www.thetreasuryofscriptureknowledge.com']) {
    assert(!m.host_permissions.includes(`https://${host}/*`), `${host} must not become a required host permission`);
  }
  assert(m.optional_host_permissions.includes('https://*/*'), 'existing optional HTTPS access must remain available');
});

test('Ask AI omnibox feature and ChatGPT host permission are removed', () => {
  const m = JSON.parse(read('manifest.json'));
  const source = read('background.js');
  assert(!m.optional_host_permissions.includes('https://chatgpt.com/*'), 'ChatGPT host permission must be removed');
  assert(!source.includes('askai'), 'Ask AI command parser and handler must be removed');
  assert(!source.includes('chatgpt.com'), 'ChatGPT composer injection and navigation must be removed');
});

// Syntax checks for all JS source files.
test('all JavaScript source files parse', () => {
  for (const f of fs.readdirSync(ROOT).filter(x=>x.endsWith('.js'))) {
    try {
      new vm.Script(read(f), {filename:f});
    } catch (error) {
      throw new Error(`${f}: ${error.message}`);
    }
  }
});


}
