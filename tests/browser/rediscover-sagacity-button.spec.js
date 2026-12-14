const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const content = fs.readFileSync(path.join(root, 'extension/content.js'), 'utf8');
const sourceCollector = fs.readFileSync(path.join(root, 'extension/source-page-collector.js'), 'utf8');
const sourceCollectorSites = fs.readFileSync(path.join(root, 'extension/source-page-collector-sites.js'), 'utf8');

test('Rediscover, Sagacity, and TSK use the existing current-page MultiVerse collector', () => {
  // Host-to-site IDs live in the shared registry imported by the worker,
  // not in the collector implementation itself.
  expect(sourceCollectorSites).toContain('"rediscover.bible": { id:"rediscover", mainWorldClickGuard:true }');
  expect(sourceCollectorSites).toContain('"sagacityweb.com": { id:"sagacity", mainWorldClickGuard:true }');
  expect(sourceCollectorSites).toContain('"thetreasuryofscriptureknowledge.com": { id:"treasury" }');
  expect(sourceCollector).toContain('if (sourceSite && !isSourceHomepage)');
  expect(sourceCollector).toContain('document.querySelectorAll("a[href]")');
  expect(sourceCollector).toContain('openSourcePageBibleReferencesInMultiVerse');
});

test('Sagacity collector recovers full references from BLB preSearch URLs', () => {
  expect(sourceCollector).toContain('if (sourceSite === "sagacity")');
  expect(sourceCollector).toContain('targetUrl.searchParams.get("Criteria")');
  expect(sourceCollector).toContain('targetHost === "blueletterbible.org"');
  expect(sourceCollector).toContain('/^\\/search\\/preSearch\\.cfm$/i.test(targetUrl.pathname)');
  expect(sourceCollector).toContain('String(targetUrl.searchParams.get("Criteria") || "").replace(/\\+/g, " ")');
  expect(content).toContain('if (/^Matt\\.?$/i.test(value)) return "Matthew";');
  expect(sourceCollector).toContain('normalizeSourceBibleBook(sagacityCriteriaReference.book)');
});

test('Sagacity dotted BLB Criteria resolves Matt. 12.37 as Matthew 12:37', () => {
  const extractFunction = name => {
    const start = content.indexOf('function ' + name + '(');
    expect(start, 'expected ' + name + ' helper in production source').toBeGreaterThan(-1);
    const end = content.indexOf('\n}', start) + 2;
    expect(end).toBeGreaterThan(start + 2);
    return content.slice(start, end);
  };
  const cueDefinition = content.match(/^const VERSE_CUE_TOKEN_SOURCE = .*;$/m)?.[0];
  expect(cueDefinition).toBeTruthy();
  const helpers = vm.runInNewContext([
    cueDefinition,
    extractFunction('decodeSafe'),
    extractFunction('parseRef'),
    extractFunction('normalizeSourceBibleBook'),
    '({ parseRef, normalizeSourceBibleBook })'
  ].join('\n'));
  const target = new URL('https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Matt.+12.37&t=ESV');
  const criteria = target.searchParams.get('Criteria').replace(
    /^(.*?)\s+(\d+)\.(\d+(?:-\d+)?)$/,
    '$1 $2:$3'
  );
  const parsed = helpers.parseRef(criteria);
  expect(parsed).toEqual({ book: 'Matt', chapter: 12, from: 37, to: null });
  expect(helpers.normalizeSourceBibleBook(parsed.book)).toBe('Matthew');
});

test('Sagacity BLB Criteria remains a fallback and does not replace valid captions', () => {
  const collector = sourceCollector.slice(sourceCollector.indexOf('function collectSourcePageBibleReferences'));
  const captionFallback = collector.indexOf('if (!parsed) parsed = parseRef(label);');
  const criteriaFallback = collector.indexOf('if (!parsed) parsed = sagacityCriteriaReference;');
  const resolutionFallback = collector.indexOf('if (!resolved && sourceSite === "sagacity" && sagacityCriteriaReference)');
  expect(captionFallback).toBeGreaterThan(-1);
  expect(criteriaFallback).toBeGreaterThan(captionFallback);
  expect(resolutionFallback).toBeGreaterThan(criteriaFallback);
});

test('Sagacity browser collector captures Matt. 12:37 from malformed nested BLB anchors', async ({ page }) => {
  const extractFunction = (source, name) => {
    const start = source.indexOf('function ' + name + '(');
    expect(start, 'expected ' + name + ' helper in source').toBeGreaterThan(-1);
    const end = source.indexOf('\n}', start) + 2;
    expect(end).toBeGreaterThan(start + 2);
    return source.slice(start, end);
  };
  const collectorStart = sourceCollector.indexOf('function collectSourcePageBibleReferences()');
  expect(collectorStart).toBeGreaterThan(-1);
  const collectorEnd = sourceCollector.indexOf('\n        function showSourcePageMultiVerseStatus', collectorStart);
  expect(collectorEnd).toBeGreaterThan(collectorStart);
  const collectorSource = sourceCollector.slice(collectorStart, collectorEnd);

  await page.setContent(`
    <main>
      <p>
        <a href="https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Matt.+12.37&amp;t=ESV"><a href="https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Matt.+12.37&amp;t=NLT" rel="NLT.Matt.12.37" class="BLBST_a" style="white-space: nowrap;">Matt. 12:37</a></a>
      </p>
    </main>
  `);
  // Use the real Bible book table and reference resolver in the browser.
  await page.addScriptTag({ path: path.join(root, 'extension/books.js') });
  await page.addScriptTag({ path: path.join(root, 'extension/book-aliases.js') });
  await page.addScriptTag({ path: path.join(root, 'extension/reference-core.js') });

  const cueDefinition = content.match(/^const VERSE_CUE_TOKEN_SOURCE = .*;$/m)?.[0];
  expect(cueDefinition).toBeTruthy();
  const helpers = [
    cueDefinition,
    extractFunction(content, 'normalizeSelectionText'),
    extractFunction(content, 'decodeSafe'),
    extractFunction(content, 'parseRef'),
    extractFunction(content, 'bookKey'),
    extractFunction(content, 'blbUrl'),
    extractFunction(content, 'normalizeSourceBibleBook'),
    extractFunction(content, 'formatSourceBibleBookName'),
    collectorSource
  ].join('\n');
  const refs = await page.evaluate(helperSource => {
    const collect = new Function(
      'sourceSite', 'buttonId',
      helperSource + '\nreturn collectSourcePageBibleReferences;'
    )('sagacity', 'test-collector-button');
    return collect();
  }, helpers);

  expect(refs.some(ref =>
    ref.book.toLowerCase() === 'matthew' &&
    ref.chapter === 12 &&
    ref.from === 37 &&
    (ref.to == null || ref.to === 37)
  )).toBe(true);
});


test('Sagacity direct BLB links reuse the redirected Criteria tab when global redirects are OFF', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  const sourceUrl = 'https://sagacityweb.com/the-digital-harlot-resisting-the-seduction-of-modern-babylon/';
  const preSearchUrl = 'https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Revelation+17.4&t=NLT';
  const finalSearchUrl = 'https://www.blueletterbible.org/search/search.cfm?Criteria=Revelation+17%3A4&t=NLT';
  const existingSearchUrl = 'https://blueletterbible.org/search/search.cfm?Criteria=Revelation+17%3A4&t=NLT';

  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{}
  });

  const serveSagacityFixture = route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>Sagacity direct BLB link test</title></head><body>' +
      '<a id="blb-search" target="_blank" href="__PRESEARCH__">Revelation 17:4</a>' +
      '</body></html>'.replace('__PRESEARCH__', preSearchUrl)
  });
  await context.route('https://sagacityweb.com/**', serveSagacityFixture);
  await context.route('https://www.sagacityweb.com/**', serveSagacityFixture);
  await context.route('https://www.blueletterbible.org/search/preSearch.cfm**', route =>
    route.fulfill({
      status:302,
      headers:{location:finalSearchUrl}
    })
  );
  await context.route('https://blueletterbible.org/search/search.cfm**', route =>
    route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><head><title>BLB Search</title></head><body>Revelation 17:4</body></html>'
    })
  );
  await context.route('https://www.blueletterbible.org/search/search.cfm**', route =>
    route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><head><title>BLB Search</title></head><body>Revelation 17:4</body></html>'
    })
  );

  const existingSearchTab = await extensionWorker.evaluate(async url =>
    chrome.tabs.create({url, active:false}), existingSearchUrl
  );
  await page.goto(sourceUrl, {waitUntil:'domcontentloaded'});
  await expect.poll(() => page.evaluate(() =>
    window.__blbSourcePassageClickGuardInstalled === true
  )).toBe(true);

  const matchingSearchTabs = () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({url:[
      'https://www.blueletterbible.org/*',
      'https://blueletterbible.org/*'
    ]});
    return tabs.filter(tab => {
      try {
        const url = new URL(tab.pendingUrl || tab.url || '');
        return /^\/search\/(?:preSearch|search)\.cfm$/i.test(url.pathname) &&
          (url.searchParams.get('Criteria') || '').trim().replace(/\s+/g, ' ').replace(/(\d+)\s*\.\s*(\d+(?:-\d+)?)/g, '$1:$2').toLowerCase() ===
            'revelation 17:4';
      } catch (_) {
        return false;
      }
    }).map(tab => ({id:tab.id,url:tab.url,pendingUrl:tab.pendingUrl || ''}));
  });

  await page.locator('#blb-search').click();
  await expect.poll(async () => {
    const tabs = await matchingSearchTabs();
    return tabs.some(tab => {
      try { return new URL(tab.url || tab.pendingUrl).pathname.toLowerCase() === '/search/search.cfm'; }
      catch (_) { return false; }
    });
  }, {timeout:10000}).toBe(true);
  const firstTabs = await matchingSearchTabs();
  expect(firstTabs).toHaveLength(1);
  expect(firstTabs[0].id).toBe(existingSearchTab.id);

  await page.locator('#blb-search').click();
  await expect.poll(async () => (await matchingSearchTabs()).length, {timeout:10000}).toBe(1);
  expect(await matchingSearchTabs()).toHaveLength(1);
  expect(page.url()).toBe(sourceUrl);
});


test('Sagacity direct BLB links reuse the existing Criteria tab when global redirects are ON', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  const sourceUrl = 'https://sagacityweb.com/the-digital-harlot-resisting-the-seduction-of-modern-babylon/';
  const preSearchUrl = 'https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Revelation+17.4&t=NLT';
  const finalSearchUrl = 'https://www.blueletterbible.org/search/search.cfm?Criteria=Revelation+17%3A4&t=NLT';
  const existingSearchUrl = 'https://blueletterbible.org/search/search.cfm?Criteria=Revelation+17%3A4&t=NLT';

  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{}
  });

  const serveSagacityFixture = route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>Sagacity direct BLB link test</title></head><body>' +
      '<a id="blb-search" target="_blank" href="__PRESEARCH__">Revelation 17:4 (NLT)</a>' +
      '</body></html>'.replace('__PRESEARCH__', preSearchUrl)
  });
  await context.route('https://sagacityweb.com/**', serveSagacityFixture);
  await context.route('https://www.sagacityweb.com/**', serveSagacityFixture);
  await context.route('https://www.blueletterbible.org/search/preSearch.cfm**', route =>
    route.fulfill({status:302,headers:{location:finalSearchUrl}})
  );
  await context.route('https://blueletterbible.org/search/search.cfm**', route =>
    route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><head><title>BLB Search</title></head><body>Revelation 17:4</body></html>'
    })
  );
  await context.route('https://www.blueletterbible.org/search/search.cfm**', route =>
    route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><head><title>BLB Search</title></head><body>Revelation 17:4</body></html>'
    })
  );

  const existingSearchTab = await extensionWorker.evaluate(async url =>
    chrome.tabs.create({url, active:false}), existingSearchUrl
  );
  await page.goto(sourceUrl, {waitUntil:'domcontentloaded'});
  await expect.poll(() => page.evaluate(() =>
    window.__blbSourcePassageClickGuardInstalled === true
  )).toBe(true);
  await expect.poll(() => page.evaluate(() =>
    document.documentElement?.getAttribute('data-blb-source-redirect-settings-ready') === 'true'
  )).toBe(true);

  const matchingSearchTabs = () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({url:[
      'https://www.blueletterbible.org/*',
      'https://blueletterbible.org/*'
    ]});
    return tabs.filter(tab => {
      try {
        const url = new URL(tab.pendingUrl || tab.url || '');
        return /^\/search\/(?:preSearch|search)\.cfm$/i.test(url.pathname) &&
          (url.searchParams.get('Criteria') || '').trim().replace(/\s+/g, ' ').replace(/(\d+)\s*\.\s*(\d+(?:-\d+)?)/g, '$1:$2').toLowerCase() ===
            'revelation 17:4';
      } catch (_) {
        return false;
      }
    }).map(tab => ({id:tab.id,url:tab.url,pendingUrl:tab.pendingUrl || ''}));
  });

  await page.locator('#blb-search').click();
  await expect.poll(async () => {
    const tabs = await matchingSearchTabs();
    return tabs.some(tab => {
      try { return new URL(tab.url || tab.pendingUrl).pathname.toLowerCase() === '/search/search.cfm'; }
      catch (_) { return false; }
    });
  }, {timeout:10000}).toBe(true);
  expect(await matchingSearchTabs()).toHaveLength(1);
  expect((await matchingSearchTabs())[0].id).toBe(existingSearchTab.id);

  await page.locator('#blb-search').click();
  await expect.poll(async () => (await matchingSearchTabs()).length, {timeout:10000}).toBe(1);
  expect((await matchingSearchTabs())[0].id).toBe(existingSearchTab.id);
  expect(page.url()).toBe(sourceUrl);
});
