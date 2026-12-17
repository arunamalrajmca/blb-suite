'use strict';

// Builds a disposable unpacked extension copy with guarded dynamic entry wired
// into the real MV3 background worker. Never writes to extension/ or main.
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const sourceExtension = path.join(repoRoot, 'extension');
const guardSource = path.join(repoRoot, 'experiments/guarded-content-entry-prototype/guarded-content-entry.js');
const defaultOutput = path.join(repoRoot, 'experiments/guarded-content-entry-prototype/unpacked-build');

function replaceExactlyOnce(source, before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error('Expected exactly one ' + label + ' anchor; found ' + count);
  return source.replace(before, after);
}

function buildGuardedEntryExtension(outputPath = defaultOutput) {
  const output = path.resolve(outputPath);
  if (output === sourceExtension || output.startsWith(sourceExtension + path.sep)) {
    throw new Error('Output must be outside the production extension directory');
  }
  fs.rmSync(output, {recursive:true, force:true});
  fs.cpSync(sourceExtension, output, {recursive:true});

  const guardTarget = path.join(output, 'guarded-content-entry.js');
  fs.copyFileSync(guardSource, guardTarget);

  // Test-build-only readiness markers. They write navigation-relative
  // performance.now() values to the document root so Brave DevTools can read
  // them after the page is interactive. Production extension files are untouched.
  fs.writeFileSync(path.join(output, 'guarded-entry-isolated-ready.js'), `
(() => {
  const root = document.documentElement;
  if (!root) return;
  root.dataset.blbGuardedIsolatedReadyMs = performance.now().toFixed(3);
  console.info('[Guarded-entry timing] isolated feature bundle ready at',
    root.dataset.blbGuardedIsolatedReadyMs, 'ms after navigation start');
})();
`);
  fs.writeFileSync(path.join(output, 'guarded-entry-main-ready.js'), `
(() => {
  const root = document.documentElement;
  if (!root) return;
  root.dataset.blbGuardedMainReadyMs = performance.now().toFixed(3);
  console.info('[Guarded-entry timing] MAIN-world collector ready at',
    root.dataset.blbGuardedMainReadyMs, 'ms after navigation start');
})();
`);

  const backgroundPath = path.join(output, 'background.js');
  let background = fs.readFileSync(backgroundPath, 'utf8');
  const registrationAnchor = 'async function registerRuntimeContentScriptForPattern(tab, files = BLB_CONTENT_SCRIPT_FILES, permissionCheck = hasHostAccessForTab) {';
  background = replaceExactlyOnce(background, registrationAnchor,
    registrationAnchor + "\n  // TEST BUILD ONLY: persistent dynamic registrations load the lightweight guard.\n  files = ['regex-patterns.js', 'guarded-content-entry.js'];",
    'runtime registration function');

  // Route every dynamic-host activation path, including current-tab recovery
  // and direct executeScript fallback, through the guard. Preserve the original
  // resolver for the trusted background message handler so it can inject the
  // actual feature files after independently validating the requesting document.
  const activationAnchor = 'function isHttpPageUrl(url) {';
  const activationWrapper = `const guardedEntryOriginalContentScriptFilesForTab = contentScriptFilesForTab;
contentScriptFilesForTab = function(tab, data) {
  const files = guardedEntryOriginalContentScriptFilesForTab(tab, data);
  if (!files.length || !isHttpPageUrl(tab?.url) ||
      normalizeSiteHostname(hostnameFromTabUrl(tab.url)) === BLB_HOSTNAME) return files;
  return ['regex-patterns.js', 'guarded-content-entry.js'];
};

`;
  background = replaceExactlyOnce(background, activationAnchor,
    activationWrapper + activationAnchor,
    'dynamic activation resolver');

  const workerBridge = `
\n// TEST BUILD ONLY: bridge guarded entry requests into the real background policy.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'blbSuiteGuardedContentEntryRequestV1') return false;
  (async () => {
    if (!sender || sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
        !Number.isInteger(sender.tab?.id) || typeof sender.url !== 'string' || !sender.documentId) {
      return {ok:false, reason:'untrusted-sender'};
    }
    if (isSensitiveSiteUrl(sender.url)) return {ok:false, reason:'sensitive-document'};
    const tab = {...sender.tab, url:sender.url};
    const settings = await chrome.storage.local.get({
      masterEnabled:true, pageSelectionButtonSites:{}, doubleClickBlbSites:{}, redirectEnabled:false
    });
    if (settings.masterEnabled === false || !(await hasHostAccessForTab(tab)) ||
        !(await shouldInjectContentScriptForTab(tab, settings))) {
      return {ok:false, reason:'not-eligible'};
    }
    const files = guardedEntryOriginalContentScriptFilesForTab(tab, settings);
    if (!files.length) return {ok:false, reason:'no-feature-files'};
    const target = {tabId:tab.id, documentIds:[sender.documentId]};
    await chrome.scripting.executeScript({target, files:[...files, 'guarded-entry-isolated-ready.js'], world:'ISOLATED'});
    let hostname = '';
    try { hostname = new URL(sender.url).hostname.toLowerCase().replace(/^www\\./, ''); } catch (_) {}
    const collector = globalThis.BLBSourcePageCollectorSites?.[hostname];
    if (collector?.mainWorldClickGuard === true && files.includes('content.js')) {
      await chrome.scripting.executeScript({
        target, files:['redirect-christianity-main-world.js', 'guarded-entry-main-ready.js'], world:'MAIN'
      });
    }
    return {ok:true, isolatedFileCount:files.length};
  })().then(sendResponse, error => sendResponse({ok:false, reason:'activation-error', message:String(error)}));
  return true;
});

// A newly installed/updated test build converts persisted legacy registrations.
// The real production reconciliation and permission lifecycle remain in use.
chrome.runtime.onInstalled.addListener(() => {
  reconcileRuntimeContentScriptRegistrations().catch(error =>
    console.warn('Guarded-entry experiment registration migration is pending:', String(error))
  );
});
`;
  background += workerBridge;
  fs.writeFileSync(backgroundPath, background);

  const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
  if (manifest.background?.service_worker !== 'background.js') {
    throw new Error('Unexpected service-worker entry; refusing to build an unverified experiment');
  }
  const builtWorker = fs.readFileSync(backgroundPath, 'utf8');
  if (!builtWorker.includes('blbSuiteGuardedContentEntryRequestV1') ||
      !builtWorker.includes("files = ['regex-patterns.js', 'guarded-content-entry.js']") ||
      !builtWorker.includes('guardedEntryOriginalContentScriptFilesForTab') ||
      !builtWorker.includes("return ['regex-patterns.js', 'guarded-content-entry.js']")) {
    throw new Error('Guarded-entry bridge was not installed across all dynamic activation paths');
  }
  return {output, manifestVersion:manifest.version, workerBytes:Buffer.byteLength(builtWorker)};
}

if (require.main === module) {
  const result = buildGuardedEntryExtension(process.argv[2] || defaultOutput);
  process.stdout.write(JSON.stringify(result, null, 2) + '\\n');
}

module.exports = {buildGuardedEntryExtension};
