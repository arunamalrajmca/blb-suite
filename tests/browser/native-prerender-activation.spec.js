const { test, expect } = require('./fixtures');
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(read, description, timeoutMs = 20000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const value = read();
    if (value) return value;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function runNativePrerenderActivation({ extensionPath, targetHint }) {
  test.setTimeout(120000);
  const events = [];
  const prerenderRequests = [];
  let destination = '';
  let origin = '';
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/event') {
      events.push(Object.fromEntries(url.searchParams.entries()));
      response.writeHead(204);
      response.end();
      return;
    }
    if (url.pathname === '/source') {
      const rules = {
        prerender:[{
          source:'list',
          urls:[destination],
          eagerness:'immediate',
          target_hint:targetHint
        }]
      };
      response.writeHead(200, {
        'Content-Type':'text/html; charset=utf-8',
        'Cache-Control':'public, max-age=60'
      });
      response.end(`<!doctype html>
<html><head><title>BLB prerender source</title>
<script type="speculationrules">${JSON.stringify(rules)}</script>
<style>html,body{width:100%;height:100%;margin:0;font:24px Arial}#activate{position:fixed;inset:0;display:grid;place-items:center;box-sizing:border-box;padding:24px;background:#ffe88a;color:#111;border:0;text-align:center}</style>
</head><body><a id="activate" target="${targetHint}" href="${destination}">Activate prerendered destination</a></body></html>`);
      return;
    }
    if (url.pathname === '/destination') {
      const secPurpose = request.headers['sec-purpose'] || '';
      if (secPurpose.includes('prerender')) {
        const record = {
          url:request.url,
          secPurpose,
          responseFinished:false
        };
        prerenderRequests.push(record);
        response.once('finish', () => { record.responseFinished = true; });
      }
      response.writeHead(200, {
        'Content-Type':'text/html; charset=utf-8',
        'Cache-Control':'public, max-age=60'
      });
      response.end('<!doctype html><html><head><title>BLB prerender destination</title></head><body>Prerender destination</body></html>');
      return;
    }
    response.writeHead(404);
    response.end('Not found');
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  destination = `${origin}/destination?run=native-prerender`;

  // The Playwright extension fixture is worker-scoped. Each scenario must mutate
  // its own copy because this test appends a port-specific observer to background.js.
  const isolatedExtensionRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-native-prerender-extension-'));
  const testExtensionPath = path.join(isolatedExtensionRoot, 'extension');
  fs.cpSync(extensionPath, testExtensionPath, {recursive:true});

  const manifestPath = path.join(testExtensionPath, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.host_permissions = [...new Set([
    ...(manifest.host_permissions || []),
    'http://127.0.0.1/*'
  ])];
  manifest.permissions = [...new Set([
    ...(manifest.permissions || []),
    'webNavigation'
  ])];
  manifest.content_scripts = manifest.content_scripts || [];
  manifest.content_scripts.push({
    matches:['http://127.0.0.1/*'],
    js:['prerender-test-observer.js'],
    run_at:'document_idle'
  });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  const observerScript = `
(() => {
  const report = () => {
    if (document.prerendering) {
      document.addEventListener('prerenderingchange', report, { once:true });
      return;
    }
    let attempts = 0;
    const send = () => {
      const navigation = performance.getEntriesByType('navigation')[0];
      const payload = {
        type:'content-ready',
        url:location.href,
        activationStart:navigation?.activationStart || 0,
        fileExecuted:!!globalThis.__blbSuiteContentScriptFileExecutedV3,
        initialized:!!globalThis.__blbSuiteContentScriptLoadedV2,
        doubleClickBound:!!globalThis.__blbSuiteDoubleClickBoundV2
      };
      if ((!payload.fileExecuted || !payload.initialized) && attempts++ < 50) {
        setTimeout(send, 100);
        return;
      }
      const query = new URLSearchParams(payload);
      new Image().src = 'http://127.0.0.1:__PORT__/event?' + query.toString();
    };
    send();
  };
  if (document.prerendering) {
    document.addEventListener('prerenderingchange', report, { once:true });
  } else {
    report();
  }
})();
`.replace('__PORT__', String(server.address().port));
  fs.writeFileSync(path.join(testExtensionPath, 'prerender-test-observer.js'), observerScript);

  const backgroundPath = path.join(testExtensionPath, 'background.js');
  const testPort = server.address().port;
  const backgroundObserver = `

// Test-only observer appended to the temporary extension copy. This code is
// absent from the repository extension and reports through HTTP so the test
// does not need to attach DevTools to Chromium.
const __blbPrerenderTestPort = ${testPort};
const __blbPrerenderTestSettings = {
  masterEnabled:true,
  redirectEnabled:false,
  pageSelectionButtonSites:{'127.0.0.1':true},
  doubleClickBlbSites:{'127.0.0.1':true}
};
async function __blbPrerenderTestReport(values) {
  const query = new URLSearchParams(values);
  try {
    await fetch('http://127.0.0.1:' + __blbPrerenderTestPort + '/event?' + query.toString(), {
      cache:'no-store'
    });
  } catch (_) {}
}
async function __blbPrerenderTestInitialize() {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { masterEnabled } = await chrome.storage.local.get({masterEnabled:null});
    if (masterEnabled !== null) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  await chrome.storage.local.set(__blbPrerenderTestSettings);
  if (typeof reconcileRuntimeContentScriptRegistrations === 'function') {
    await reconcileRuntimeContentScriptRegistrations().catch(() => {});
  }
  const sourceTabs = await chrome.tabs.query({url:'http://127.0.0.1/*'});
  for (const tab of sourceTabs) {
    if (tab.url && new URL(tab.url).pathname === '/source') {
      await __blbPrerenderTestReport({
        type:'source-tab', id:tab.id, url:tab.url, active:tab.active
      });
    }
  }
  await __blbPrerenderTestReport({type:'extension-ready',tabsReplacedListenerRegistered:chrome.tabs.onReplaced.hasListener(__blbTabsReplacedListener)});
}
chrome.runtime.onInstalled.addListener(() => {
  __blbPrerenderTestInitialize().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  __blbPrerenderTestInitialize().catch(() => {});
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' || !tab.url) return;
  const pathname = new URL(tab.url).pathname;
  if (pathname === '/source') {
    __blbPrerenderTestReport({
      type:'source-tab',
      id:tabId,
      url:tab.url,
      active:tab.active
    });
  } else if (pathname === '/destination') {
    __blbPrerenderTestReport({
      type:'destination-tab',
      id:tabId,
      url:tab.url,
      active:tab.active
    });
  }
});
chrome.tabs.onCreated.addListener(tab => {
  __blbPrerenderTestReport({
    type:'tab-created',
    id:tab.id,
    url:tab.url || '',
    pendingUrl:tab.pendingUrl || ''
  });
});
const __blbTabsReplacedListener = (addedTabId, removedTabId) => {
  chrome.tabs.get(addedTabId).then(tab => {
    __blbPrerenderTestReport({
      type:'tab-replaced',
      addedTabId,
      removedTabId,
      url:tab.url
    });
  }).catch(() => {
    __blbPrerenderTestReport({type:'tab-replaced',addedTabId,removedTabId,url:''});
  });
};
chrome.tabs.onReplaced.addListener(__blbTabsReplacedListener);
chrome.webNavigation.onTabReplaced.addListener(details => {
  __blbPrerenderTestReport({
    type:'webnavigation-tab-replaced',
    tabId:details.tabId,
    replacedTabId:details.replacedTabId
  });
});
`;
  fs.appendFileSync(backgroundPath, backgroundObserver);

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-native-prerender-profile-'));
  fs.mkdirSync(path.join(userDataDir, 'Default'), { recursive:true });
  fs.writeFileSync(path.join(userDataDir, 'Default', 'Preferences'), JSON.stringify({
    net:{network_prediction_options:0}
  }));

  const chromePath = chromium.executablePath();
  const chrome = spawn(chromePath, [
    `--user-data-dir=${userDataDir}`,
    `--disable-extensions-except=${testExtensionPath}`,
    `--load-extension=${testExtensionPath}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--window-size=1280,900',
    '--window-position=0,0',
    '--enable-features=Prerender2',
    '--disable-features=PreloadingHoldback,Prerender2Holdback',
    `${origin}/source`
  ], { stdio:['ignore','ignore','pipe'], env:process.env, detached:true });

  let chromeStderr = '';
  chrome.stderr.on('data', chunk => {
    chromeStderr = (chromeStderr + chunk.toString()).slice(-12000);
  });

  try {
    await waitFor(() => events.find(event => event.type === 'extension-ready'),
      'the unpacked extension service worker to initialize its test settings');
    const sourceTab = await waitFor(() => events.find(event => event.type === 'source-tab'),
      'the source page to become the active browser tab');
    expect(sourceTab.active).toBe('true');

    await waitFor(() => prerenderRequests.find(request => request.responseFinished),
      'the destination response requested with Sec-Purpose: prefetch;prerender');
    await delay(2500);

    const windowId = await waitFor(() => {
      try {
        return execFileSync('xdotool', [
          'search','--onlyvisible','--name','BLB prerender source'
        ], {encoding:'utf8'}).trim().split('\n')[0];
      } catch (_) {
        return null;
      }
    }, 'the visible native Chromium source window');
    execFileSync('xdotool', ['windowfocus','--sync',windowId]);
    // Escape can cancel Chromium's pending prerender candidate. Activate the
    // visible link directly first, preserving the browser's native user input
    // path; if window-manager focus races the click, retry through keyboard
    // focus without sending Escape.
    // Make the activation link fill the page viewport so a click at the
    // center of the fixed-size browser window cannot miss a small target.
    // Window-relative coordinates include browser chrome; the center remains
    // safely inside the full-viewport link across toolbar-height variations.
    execFileSync('xdotool', ['mousemove','--sync','--window',windowId,'640','450']);
    execFileSync('xdotool', ['click','--clearmodifiers','1']);
    await delay(1000);
    if (!events.some(event => event.type === 'destination-tab' || event.type === 'tab-replaced')) {
      execFileSync('xdotool', ['key','--clearmodifiers','Tab','Return']);
      await delay(1000);
    }
    const navigationOrReplacement = await waitFor(() =>
      events.find(event => event.type === 'tab-replaced') ||
      events.find(event => event.type === 'destination-tab'),
    'the native browser to activate or navigate to the destination', 20000);
    if (navigationOrReplacement.type === 'destination-tab') {
      expect(navigationOrReplacement.url).toBe(destination);
    }

    const destinationTab = events.find(event => event.type === 'destination-tab');
    expect(destinationTab).toBeTruthy();
    if (targetHint === '_self') {
      expect(Number(destinationTab.id)).toBe(Number(sourceTab.id));
    } else {
      expect(Number(destinationTab.id)).not.toBe(Number(sourceTab.id));
    }

    const destinationReady = await waitFor(() =>
      events.find(event => event.type === 'content-ready' && event.url === destination),
    'the activated destination document and extension content-script readiness', 15000);
    expect(Number(destinationReady.activationStart)).toBeGreaterThan(0);
    expect(destinationReady.fileExecuted).toBe('true');
    expect(destinationReady.initialized).toBe('true');
    expect(destinationReady.doubleClickBound).toBe('true');

    // Current Speculation Rules activation navigates the existing tab in place.
    // It does not exercise the legacy hidden-tab replacement lifecycle exposed
    // by tabs.onReplaced / webNavigation.onTabReplaced.
    await delay(500);
    expect(events.some(event => event.type === 'tab-replaced')).toBe(false);
    expect(events.some(event => event.type === 'webnavigation-tab-replaced')).toBe(false);
  } catch (error) {
    throw new Error([
      error.message,
      'Prerender requests: ' + JSON.stringify(prerenderRequests),
      'Observed extension events: ' + JSON.stringify(events),
      'Chromium stderr: ' + chromeStderr.slice(-6000)
    ].join('\n\n'));
  } finally {
    const chromeExited = new Promise(resolve => {
      if (chrome.exitCode !== null || chrome.signalCode !== null) resolve();
      else chrome.once('exit', resolve);
    });
    try { process.kill(-chrome.pid, 'SIGTERM'); } catch (_) { chrome.kill('SIGTERM'); }
    const exitedGracefully = await Promise.race([
      chromeExited.then(() => true),
      delay(5000).then(() => false)
    ]);
    if (!exitedGracefully) {
      try { process.kill(-chrome.pid, 'SIGKILL'); } catch (_) { chrome.kill('SIGKILL'); }
      await Promise.race([chromeExited, delay(3000)]);
    }
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(userDataDir, {recursive:true,force:true,maxRetries:10,retryDelay:200});
    fs.rmSync(isolatedExtensionRoot, {recursive:true,force:true,maxRetries:10,retryDelay:200});
  }
}

for (const targetHint of ['_self', '_blank']) {
  test(`native Chromium ${targetHint} prerender activation initializes the activated document without tab replacement`, async ({ extensionPath }) => {
    await runNativePrerenderActivation({ extensionPath, targetHint });
  });
}
