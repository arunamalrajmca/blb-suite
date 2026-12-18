'use strict';

// Builds an instrumented CONTROL copy of the production extension.
// It preserves the legacy full-bundle registration/injection path and adds
// timing markers only after that path's feature scripts. No production files
// or permissions are changed.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {buildGuardedEntryExtension} = require('./build-guarded-content-entry-experiment');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'extension');
const defaultOutput = path.join(root, 'experiments/guarded-content-entry-prototype/baseline-unpacked-build');
const timingFiles = [
  'guarded-entry-isolated-ready.js',
  'guarded-entry-main-ready.js',
  'guarded-entry-timing-reporter.js',
  'guarded-entry-benchmark.html',
  'guarded-entry-benchmark.js'
];

function replaceOnce(sourceText, before, after, label) {
  const count = sourceText.split(before).length - 1;
  if (count !== 1) throw new Error('Expected exactly one ' + label + ' anchor; found ' + count);
  return sourceText.replace(before, after);
}

function buildBaselineExtension(outputPath = defaultOutput) {
  const output = path.resolve(outputPath);
  if (output === source || output.startsWith(source + path.sep)) {
    throw new Error('Output must be outside the production extension directory');
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-guarded-ui-'));
  try {
    const template = path.join(temp, 'template');
    buildGuardedEntryExtension(template);
    fs.rmSync(output, {recursive:true, force:true});
    fs.cpSync(source, output, {recursive:true});
    for (const file of timingFiles) {
      fs.copyFileSync(path.join(template, file), path.join(output, file));
    }

    // CONTROL BUILD ONLY: expose the same popup completion markers as the
    // guarded test build so the harness waits for the real activation response.
    const popupPath = path.join(output, 'popup.js');
    let popupSource = fs.readFileSync(popupPath, 'utf8');
    popupSource = "try { document.documentElement?.setAttribute('data-blb-test-popup-toggle-marker-version', '1'); } catch (_) {}\n" + popupSource;
    popupSource = replaceOnce(popupSource,
      `async function handlePageButtonToggle(on) {
  await setIndependentSiteFeature('pageButton', on);
}`,
      `async function handlePageButtonToggle(on) {
  try { await setIndependentSiteFeature('pageButton', on); }
  finally {
    try { document.documentElement?.setAttribute('data-blb-test-page-button-toggle-complete', String(on)); } catch (_) {}
  }
}`,
      'baseline page-button toggle completion marker');
    popupSource = replaceOnce(popupSource,
      `async function handleDoubleClickToggle(on) {
  await setIndependentSiteFeature('doubleClick', on);
}`,
      `async function handleDoubleClickToggle(on) {
  try { await setIndependentSiteFeature('doubleClick', on); }
  finally {
    try { document.documentElement?.setAttribute('data-blb-test-double-click-toggle-complete', String(on)); } catch (_) {}
  }
}`,
      'baseline double-click toggle completion marker');
    fs.writeFileSync(popupPath, popupSource);

    const contentPath = path.join(output, 'content.js');
    let contentSource = fs.readFileSync(contentPath, 'utf8');
    const doubleClickBoundAnchor = 'doubleClickBound = true;';
    const doubleClickBoundCount = contentSource.split(doubleClickBoundAnchor).length - 1;
    if (doubleClickBoundCount !== 2) {
      throw new Error('Expected two baseline Double-click listener binding sites; found ' + doubleClickBoundCount);
    }
    contentSource = contentSource.replaceAll(doubleClickBoundAnchor,
      doubleClickBoundAnchor + "\n    try { document.documentElement?.setAttribute('data-blb-test-double-click-handler-ready', 'true'); } catch (_) {}");
    fs.writeFileSync(contentPath, contentSource);

    const workerPath = path.join(output, 'background.js');
    let worker = fs.readFileSync(workerPath, 'utf8');
    const resolverAnchor = 'function isHttpPageUrl(url) {';
    const baselineResolver = `const baselineOriginalContentScriptFilesForTab = contentScriptFilesForTab;
contentScriptFilesForTab = function(tab, data) {
  const files = baselineOriginalContentScriptFilesForTab(tab, data);
  if (!files.length || !isHttpPageUrl(tab?.url) ||
      normalizeSiteHostname(hostnameFromTabUrl(tab.url)) === BLB_HOSTNAME) return files;
  // CONTROL BUILD ONLY: mark after the unchanged legacy isolated feature bundle.
  return [...files, 'guarded-entry-isolated-ready.js', 'guarded-entry-timing-reporter.js'];
};

`;
    worker = replaceOnce(worker, resolverAnchor, baselineResolver + resolverAnchor, 'content-script resolver');

    // CONTROL BUILD ONLY: persist the same selection/destination diagnostics
    // as the guarded build without enabling any guarded-entry behavior.
    const traceListenerAnchor = "chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {\n  if (!message || !ASYNC_MESSAGE_TYPES.has(message.type)) return false;";
    worker = replaceOnce(worker, traceListenerAnchor,
      "async function __blbGuardedEntryTrace(stage, detail = {}) {\n" +
      "  try {\n" +
      "    const stored = await chrome.storage.local.get({guardedEntryTraceEvents:[]});\n" +
      "    const rows = Array.isArray(stored.guardedEntryTraceEvents) ? stored.guardedEntryTraceEvents : [];\n" +
      "    rows.push({at:Date.now(),stage,...detail});\n" +
      "    await chrome.storage.local.set({guardedEntryTraceEvents:rows.slice(-100)});\n" +
      "  } catch (error) { console.warn('[BLB baseline trace storage failed]', stage, String(error)); }\n" +
      "}\n\n" + traceListenerAnchor,
      'baseline selection trace helper');
    const messageBranchAnchor = "  if (message.type === 'blbSuiteOpenSelectionText' || message.type === 'blbSuiteOpenDoubleClickSelectionText') {\n    const isDoubleClickAction = message.type === 'blbSuiteOpenDoubleClickSelectionText';";
    worker = replaceOnce(worker, messageBranchAnchor,
      messageBranchAnchor + "\n    await __blbGuardedEntryTrace('selection-message', {type:message.type, senderUrl:sender?.url || '', tabId:sender?.tab?.id ?? null, text:String(message.text || ''), contextualUrl:message.contextualReference?.url || ''});",
      'baseline selection message trace');
    const helperContextAnchor = "  if (contextualRef?.url && combinedRefs.length === 0) {\n    const contextualRefs = [contextualRef];";
    worker = replaceOnce(worker, helperContextAnchor,
      "  if (contextualRef?.url && combinedRefs.length === 0) {\n    await __blbGuardedEntryTrace('contextual-helper-enter', {text, contextualUrl:contextualRef.url, combinedRefCount:combinedRefs.length});\n    const contextualRefs = [contextualRef];",
      'baseline contextual helper trace');
    const destinationAnchor = "async function openBlbDestination(url, activeIfNew = false, activateExisting = activeIfNew) {\n  const target = String(url || '');";
    worker = replaceOnce(worker, destinationAnchor,
      "async function openBlbDestination(url, activeIfNew = false, activateExisting = activeIfNew) {\n  await __blbGuardedEntryTrace('open-destination-enter', {url:String(url || ''), activeIfNew:!!activeIfNew, activateExisting:!!activateExisting});\n  const target = String(url || '');",
      'baseline destination entry trace');
    const tabManagerAnchor = "async function createBlbTabGeneric(url, active = true, {forceNew = false} = {}) {\n  const target = String(url || '');\n  const key = canonicalBlbTabKey(target);\n";
    const tabManagerReplacement = "async function createBlbTabGeneric(url, active = true, {forceNew = false} = {}) {\n  const target = String(url || '');\n  const key = canonicalBlbTabKey(target);\n  const trace = async entry => {\n    try {\n      const stored = await chrome.storage.local.get({guardedEntryTabManagerTrace:[]});\n      const rows = Array.isArray(stored.guardedEntryTabManagerTrace) ? stored.guardedEntryTabManagerTrace : [];\n      rows.push({at:Date.now(), target, key, ...entry});\n      await chrome.storage.local.set({guardedEntryTabManagerTrace:rows.slice(-100)});\n    } catch (_) {}\n  };\n  await trace({stage:'enter',active:!!active,forceNew:!!forceNew,rememberedId:blbLogicalTabRegistry.get(key) ?? null});\n";
    worker = replaceOnce(worker, tabManagerAnchor, tabManagerReplacement, 'baseline tab manager trace');
    const createAnchor = "  const created = await chrome.tabs.create({url:target, active:!!active});\n  if (created?.id != null) {\n";
    worker = replaceOnce(worker, createAnchor,
      "  await trace({stage:'create-call',active:!!active});\n" + createAnchor.replace("  const created", "  const created") +
      "  await trace({stage:'create-result',id:created?.id ?? null,url:created?.url || '',pendingUrl:created?.pendingUrl || ''});\n",
      'baseline tab creation trace');
    const reusedAnchor = "    if (remembered?.id != null && rememberedIsBlbTab) {\n      return {tab: remembered, reused: true};\n    }\n";
    worker = replaceOnce(worker, reusedAnchor,
      "    if (remembered?.id != null && rememberedIsBlbTab) {\n      await trace({stage:'reuse-remembered',id:remembered.id,url:rememberedUrl});\n      return {tab: remembered, reused: true};\n    }\n",
      'baseline remembered tab trace');

    worker = replaceOnce(worker,
      "const mainWorldFiles = ['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js'];",
      "const mainWorldFiles = ['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js', 'guarded-entry-main-ready.js'];",
      'persistent MAIN-world files');
    const mainInjectionAnchor = "files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js'],";
    const mainInjectionCount = worker.split(mainInjectionAnchor).length - 1;
    if (mainInjectionCount < 1) throw new Error('Expected current-tab MAIN-world injection anchor');
    worker = worker.replaceAll(mainInjectionAnchor,
      "files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js', 'guarded-entry-main-ready.js'],");

    // Persist the instrumented worker into the disposable copy before verification.
    fs.writeFileSync(workerPath, worker);

    const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
    if (manifest.background?.service_worker !== 'background.js') {
      throw new Error('Unexpected service-worker entry; refusing to build an unverified baseline');
    }
    const built = fs.readFileSync(workerPath, 'utf8');
    if (!built.includes('baselineOriginalContentScriptFilesForTab') ||
        !built.includes('guarded-entry-isolated-ready.js') ||
        !built.includes('guarded-entry-main-ready.js') ||
        built.includes('blbSuiteGuardedContentEntryRequestV1')) {
      throw new Error('Baseline worker verification failed');
    }
    return {output, workerBytes:Buffer.byteLength(built), timingFiles};
  } finally {
    fs.rmSync(temp, {recursive:true, force:true});
  }
}

if (require.main === module) {
  const result = buildBaselineExtension(process.argv[2] || defaultOutput);
  console.log('Built instrumented legacy baseline at ' + result.output);
  console.log('Background worker: ' + result.workerBytes + ' bytes');
}

module.exports = {buildBaselineExtension};
