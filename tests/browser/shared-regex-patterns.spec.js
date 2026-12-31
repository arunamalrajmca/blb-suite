const { test, expect } = require('./fixtures');

test('shared regex catalog exposes stable BLB constants and independent regex instances', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => {
    const firstWhitespace = BLBShared.regex.whitespace();
    const secondWhitespace = BLBShared.regex.whitespace();
    firstWhitespace.test('one two');
    const independentState = secondWhitespace.lastIndex === 0;
    const booleanWords = BLBShared.regex.booleanOperatorWords();
    const operatorMatches = 'truth AND grace or peace'.match(booleanWords);
    return {
      hostname: BLBShared.hostnames.blb,
      origin: BLBShared.urls.blbOrigin,
      search: BLBShared.urls.blbSearch,
      independentState,
      operatorMatches,
      regexProperties: Object.keys(BLBShared.regex).sort()
    };
  });

  expect(result.hostname).toBe('blueletterbible.org');
  expect(result.origin).toBe('https://www.blueletterbible.org');
  expect(result.search).toBe('https://www.blueletterbible.org/search/search.cfm');
  expect(result.independentState).toBe(true);
  expect(result.operatorMatches).toEqual(['AND', 'or']);
  expect(result.regexProperties).toEqual(['booleanOperatorWords', 'whitespace']);
});


test('reference parser accepts source citation markers vs. and v-number forms', async ({ extensionWorker }) => {
  const refs = await extensionWorker.evaluate(() => resolveBibleReferenceText(
    '1 Samuel 15 vs. 10; John 3 v16; Romans 8:v(1)-2'
  ).map(ref => [ref.book, ref.chapter, ref.from, ref.to]));
  expect(refs).toEqual([
    ['1 samuel', 15, 10, 10],
    ['john', 3, 16, 16],
    ['romans', 8, 1, 2]
  ]);
});

test('reference parser expands abbreviated book context in semicolon lists', async ({ extensionWorker }) => {
  const refs = await extensionWorker.evaluate(() => resolveBibleReferenceText(
    '(Pr 10:20,31; 15:2; 21:23; Eccl 10:12-14)'
  ).map(ref => [ref.book, ref.chapter, ref.from, ref.to]));

  expect(refs).toEqual([
    ['proverbs', 10, 20, 20],
    ['proverbs', 10, 31, 31],
    ['proverbs', 15, 2, 2],
    ['proverbs', 21, 23, 23],
    ['ecclesiastes', 10, 12, 14]
  ]);
});

test('reference parser expands shorthand chapters and same-chapter comma verses in source order', async ({ extensionWorker }) => {
  const refs = await extensionWorker.evaluate(() => resolveBibleReferenceText(
    'Job 5:21; Jas 3:9-12. Pr 12:18; 13:10; 14:16; 18:6-7,21; 21:24; 28:25; 29:20'
  ).map(ref => [ref.book, ref.chapter, ref.from, ref.to]));

  expect(refs).toEqual([
    ['job', 5, 21, 21],
    ['james', 3, 9, 12],
    ['proverbs', 12, 18, 18],
    ['proverbs', 13, 10, 10],
    ['proverbs', 14, 16, 16],
    ['proverbs', 18, 6, 7],
    ['proverbs', 18, 21, 21],
    ['proverbs', 21, 24, 24],
    ['proverbs', 28, 25, 25],
    ['proverbs', 29, 20, 20]
  ]);
});


test('reference parser normalizes Unicode mathematical-bold Bible references', async ({ extensionWorker }) => {
  const refs = await extensionWorker.evaluate(() => ({
    styled: resolveBibleReferenceText('𝐏𝐫𝐨𝐯𝐞𝐫𝐛𝐬 𝟏𝟒:𝟑')
      .map(ref => [ref.book, ref.chapter, ref.from, ref.to]),
    ordinary: resolveBibleReferenceText('Proverbs 14:3')
      .map(ref => [ref.book, ref.chapter, ref.from, ref.to])
  }));

  expect(refs.styled).toEqual([['proverbs', 14, 3, 3]]);
  expect(refs.ordinary).toEqual([['proverbs', 14, 3, 3]]);
});

test('reference parser accepts verse-part suffixes without changing the destination verse', async ({ extensionWorker }) => {
  const refs = await extensionWorker.evaluate(() => ({
    esther: resolveBibleReferenceText('"...such a time as this." (Esther 4:14c)')
      .map(ref => [ref.book, ref.chapter, ref.from, ref.to, ref.url]),
    romans: resolveBibleReferenceText('"For whatsoever things were written aforetime..." (Romans 15:4a)')
      .map(ref => [ref.book, ref.chapter, ref.from, ref.to, ref.url])
  }));

  expect(refs.esther).toEqual([[
    'esther', 4, 14, 14, 'https://www.blueletterbible.org/kjv/est/4/14/'
  ]]);
  expect(refs.romans).toEqual([[
    'romans', 15, 4, 4, 'https://www.blueletterbible.org/kjv/rom/15/4/'
  ]]);
});

test('all .biz, .shop, and .store domains are excluded by the shared sensitive-site classifier', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => ({
    apex: BLBShared.isSensitiveSiteHostname('example.biz'),
    www: BLBShared.isSensitiveSiteHostname('www.example.biz'),
    nested: BLBShared.isSensitiveSiteHostname('account.portal.example.biz'),
    shop: BLBShared.isSensitiveSiteHostname('www.example.shop'),
    shopNested: BLBShared.isSensitiveSiteHostname('account.example.shop'),
    store: BLBShared.isSensitiveSiteHostname('www.example.store'),
    storeNested: BLBShared.isSensitiveSiteHostname('account.example.store'),
    url: BLBShared.isSensitiveSiteUrl('https://example.biz/account/profile'),
    bizLabelBeforeCom: BLBShared.isSensitiveSiteHostname('example.biz.com'),
    bizLabelAfterCom: BLBShared.isSensitiveSiteHostname('example.com.biz'),
    shopLabel: BLBShared.isSensitiveSiteHostname('shop.example.com'),
    storeLabel: BLBShared.isSensitiveSiteHostname('example.store.com'),
    nestedLabel: BLBShared.isSensitiveSiteHostname('portal.shop.example.com'),
    embeddedWord: BLBShared.isSensitiveSiteHostname('myshop.example.com'),
    pathOnly: BLBShared.isSensitiveSiteUrl('https://example.com/shop/store/biz'),
    queryOnly: BLBShared.isSensitiveSiteUrl('https://example.com/?destination=example.biz'),
    unrelatedTld: BLBShared.isSensitiveSiteHostname('example.com')
  }));
  expect(result).toEqual({
    apex: true,
    www: true,
    nested: true,
    shop: true,
    shopNested: true,
    store: true,
    storeNested: true,
    url: true,
    bizLabelBeforeCom: true,
    bizLabelAfterCom: true,
    shopLabel: true,
    storeLabel: true,
    nestedLabel: true,
    embeddedWord: false,
    pathOnly: false,
    queryOnly: false,
    unrelatedTld: false
  });
});

test('shared sensitive-site classifier covers known providers without keyword false positives', async ({ page, extensionStorage, extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => ({
    chase: BLBShared.isSensitiveSiteHostname('chase.com'),
    citiSubdomain: BLBShared.isSensitiveSiteHostname('online.citi.com'),
    indianBank: BLBShared.isSensitiveSiteHostname('www.hdfcbank.com'),
    patientPortal: BLBShared.isSensitiveSiteHostname('portal.mychart.com'),
    hospital: BLBShared.isSensitiveSiteHostname('apollohospitals.com'),
    insurance: BLBShared.isSensitiveSiteHostname('member.aetna.com'),
    government: BLBShared.isSensitiveSiteHostname('agency.example.gov'),
    governmentSubdomain: BLBShared.isSensitiveSiteHostname('portal.department.example.gov'),
    indianGovernment: BLBShared.isSensitiveSiteHostname('services.example.gov.in'),
    ukGovernment: BLBShared.isSensitiveSiteHostname('portal.department.example.gov.uk'),
    scottishGovernment: BLBShared.isSensitiveSiteHostname('portal.department.gov.scot'),
    welshGovernment: BLBShared.isSensitiveSiteHostname('services.gov.wales'),
    governmentTld: BLBShared.isSensitiveSiteHostname('agency.gov'),
    lookalikeGov: BLBShared.isSensitiveSiteHostname('example.gov.com'),
    healthInformationSite: BLBShared.isSensitiveSiteHostname('healthline.com'),
    financeContentSubdomain: BLBShared.isSensitiveSiteHostname('finance.yahoo.com'),
    unrelated: BLBShared.isSensitiveSiteHostname('example.com'),
    paymentsPath: BLBShared.isSensitiveSiteUrl('https://example.com/payments'),
    paymentsSegment: BLBShared.isSensitiveSiteUrl('https://example.com/account/payments-details'),
    paymentsQuery: BLBShared.isSensitiveSiteUrl('https://example.com/checkout?flow=payments'),
    paymentsCaseInsensitive: BLBShared.isSensitiveSiteUrl('https://example.com/PAYMENTS/Confirm'),
    unrelatedPage: BLBShared.isSensitiveSiteUrl('https://example.com/account/profile'),
    paymentDomain: BLBShared.isSensitiveSiteUrl('https://payments.example.com/account'),
    hospitalPath: BLBShared.isSensitiveSiteUrl('https://example.com/patient/hospital-record'),
    healthcareQuery: BLBShared.isSensitiveSiteUrl('https://example.com/search?next=healthcare'),
    medicalFragment: BLBShared.isSensitiveSiteUrl('https://example.com/account#medical-record'),
    chromeWebStore: BLBShared.isSensitiveSiteHostname('chromewebstore.google.com'),
    chromeWebStoreSubdomain: BLBShared.isSensitiveSiteHostname('sub.chromewebstore.google.com'),
    chromeWebStoreUrl: BLBShared.isSensitiveSiteUrl('https://chromewebstore.google.com/detail/example'),
    githubDomain: BLBShared.isSensitiveSiteUrl('https://github.com/arunamalrajmca/blb-suite'),
    githubSubdomain: BLBShared.isSensitiveSiteUrl('https://gist.github.com/arunamalrajmca/123'),
    googleAccounts: BLBShared.isSensitiveSiteHostname('accounts.google.com'),
    googleAccountsNested: BLBShared.isSensitiveSiteHostname('signin.accounts.google.com'),
    googleAccountsUrl: BLBShared.isSensitiveSiteUrl('https://accounts.google.com/signin/v2/identifier'),
    googleServices: BLBShared.isSensitiveSiteHostname('services.google.com'),
    googleServicesSubdomain: BLBShared.isSensitiveSiteUrl('https://api.services.google.com/'),
    myAccountGoogle: BLBShared.isSensitiveSiteUrl('https://myaccount.google.com/'),
    unrelatedGoogleHost: BLBShared.isSensitiveSiteHostname('www.google.com'),
    medicalCaseInsensitive: BLBShared.isSensitiveSiteUrl('https://example.com/MEDICAL/refill'),
    urlKeywordsFrozen: Object.isFrozen(BLBShared.sensitiveSiteUrlKeywords),
    mychartPath: BLBShared.isSensitiveSiteUrl('https://example.com/portal/mychart'),
    bankingPath: BLBShared.isSensitiveSiteUrl('https://example.com/online/banking'),
    financePath: BLBShared.isSensitiveSiteUrl('https://example.com/personal/finance'),
    insurancePath: BLBShared.isSensitiveSiteUrl('https://example.com/insurance/claims'),
    policyQuery: BLBShared.isSensitiveSiteUrl('https://example.com/search?type=policies'),
    doctorPath: BLBShared.isSensitiveSiteUrl('https://example.com/find-a-doctor'),
    legalPath: BLBShared.isSensitiveSiteUrl('https://example.com/legal/court-records'),
    accountPath: BLBShared.isSensitiveSiteUrl('https://example.com/account/profile'),
    billingPath: BLBShared.isSensitiveSiteUrl('https://example.com/billing/history'),
    taxPath: BLBShared.isSensitiveSiteUrl('https://example.com/tax/filing'),
    unrelatedKeywordPage: BLBShared.isSensitiveSiteUrl('https://example.com/articles/gardening'),
    russianTld: BLBShared.isSensitiveSiteHostname('example.ru'),
    russianSubdomain: BLBShared.isSensitiveSiteHostname('portal.example.ru'),
    cameo: BLBShared.isSensitiveSiteUrl('https://www.cameo.com/'),
    imdbSubdomain: BLBShared.isSensitiveSiteUrl('https://m.imdb.com/title/example'),
    sensibullSubdomain: BLBShared.isSensitiveSiteHostname('app.sensibull.com'),
    zerodhaSubdomain: BLBShared.isSensitiveSiteHostname('kite.zerodha.com'),
    tradingviewSubdomain: BLBShared.isSensitiveSiteHostname('www.tradingview.com'),
    amazonComSubdomain: BLBShared.isSensitiveSiteHostname('www.amazon.com'),
    amazonInSubdomain: BLBShared.isSensitiveSiteHostname('www.amazon.in'),
    paypalSubdomain: BLBShared.isSensitiveSiteHostname('www.paypal.com'),
    flipkartSubdomain: BLBShared.isSensitiveSiteHostname('www.flipkart.com'),
    chromeInternal: BLBShared.isSensitiveSiteUrl('chrome://settings/'),
    braveInternal: BLBShared.isSensitiveSiteUrl('brave://settings/'),
    chromeExtensions: BLBShared.isSensitiveSiteUrl('chrome://extensions/'),
    chromeExtensionsNoSlash: BLBShared.isSensitiveSiteUrl('chrome://extensions'),
    braveExtensions: BLBShared.isSensitiveSiteUrl('brave://extensions/'),
    braveExtensionsQuery: BLBShared.isSensitiveSiteUrl('brave://extensions/?id=example'),
    extensionsLookalike: BLBShared.isSensitiveSiteUrl('chrome://extensions.evil/'),
    unrelatedRuLookalike: BLBShared.isSensitiveSiteHostname('example.ru.com')
  }));
  expect(result).toMatchObject({
    chase: true,
    citiSubdomain: true,
    indianBank: true,
    patientPortal: true,
    hospital: true,
    insurance: true,
    government: true,
    governmentSubdomain: true,
    indianGovernment: true,
    ukGovernment: true,
    scottishGovernment: true,
    welshGovernment: true,
    governmentTld: true,
    lookalikeGov: false,
    healthInformationSite: false,
    financeContentSubdomain: false,
    unrelated: false,
    paymentsPath: true,
    paymentsSegment: true,
    paymentsQuery: true,
    paymentsCaseInsensitive: true,
    unrelatedPage: false,
    paymentDomain: true,
    hospitalPath: true,
    healthcareQuery: true,
    medicalFragment: false,
    chromeWebStore: true,
    chromeWebStoreSubdomain: true,
    chromeWebStoreUrl: true,
    githubDomain: true,
    githubSubdomain: true,
    googleAccounts: true,
    googleAccountsNested: true,
    googleAccountsUrl: true,
    googleServices: true,
    googleServicesSubdomain: true,
    myAccountGoogle: true,
    unrelatedGoogleHost: false,
    medicalCaseInsensitive: true,
    urlKeywordsFrozen: true,
    insurancePath: true,
    policyQuery: true,
    doctorPath: false,
    legalPath: true,
    accountPath: false,
    mychartPath: true,
    bankingPath: true,
    financePath: true,
    billingPath: true,
    taxPath: true,
    unrelatedKeywordPage: false,
    russianTld: true,
    russianSubdomain: true,
    cameo: true,
    imdbSubdomain: true,
    sensibullSubdomain: true,
    zerodhaSubdomain: true,
    tradingviewSubdomain: true,
    amazonComSubdomain: true,
    amazonInSubdomain: true,
    paypalSubdomain: true,
    flipkartSubdomain: true,
    chromeInternal: true,
    braveInternal: true,
    chromeExtensions: false,
    chromeExtensionsNoSlash: false,
    braveExtensions: false,
    braveExtensionsQuery: false,
    extensionsLookalike: true,
    unrelatedRuLookalike: false
  });

    const hosts = ['bible.example', 'christian.example', 'church.example', 'grace.example', 'faith.example'];
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: Object.fromEntries(hosts.map(host => [host, true])),
      doubleClickBlbSites: {}
    });
    await page.route('https://**/*', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>Trusted hostname exclusion fixture</title></head><body>John 3:16</body></html>'
    }));

    const hasContentScriptExecuted = async url => extensionWorker.evaluate(async targetUrl => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find(item => item.url === targetUrl);
      if (!Number.isInteger(tab?.id)) return null;
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'ISOLATED',
        func: () => window.__blbSuiteContentScriptFileExecutedV3 === true
      });
      return result?.result === true;
    }, url);

    for (const host of hosts) {
      const registrationPattern = 'https://' + host + '/*';
      for (const path of ['/account/payments?next=medical', '/tamil/resources']) {
        const targetUrl = 'https://' + host + path;
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
        await expect.poll(() => hasContentScriptExecuted(targetUrl), {
          message: 'trusted hostname must execute the content bundle on ' + path + ': ' + host,
          timeout: 15000
        }).toBe(true);
      }
      const registration = await extensionWorker.evaluate(pattern =>
        chrome.scripting.getRegisteredContentScripts().then(items =>
          items.find(item => (item.matches || []).includes(pattern))
        ), registrationPattern);
      expect(registration, 'dynamic registration should exist for ' + host).toBeTruthy();
      expect(registration.excludeMatches || [], 'trusted host must not receive URL-keyword exclusions: ' + host).toEqual([]);
    }
});


test('sensitive payment URLs suppress injection while trusted BLB destinations remain eligible', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({
      masterEnabled: true,
      redirectEnabled: false,
      pageSelectionButtonSites: { 'example.com': true, 'blueletterbible.org': true },
      doubleClickBlbSites: { 'example.com': true }
    });
    const tab = { id: 987654, url: 'https://example.com/account/payments-details' };
    return {
      scripts: contentScriptFilesForTab(tab, {
        redirectEnabled: false,
        pageSelectionButtonSites: { 'example.com': true },
        doubleClickBlbSites: { 'example.com': true }
      }),
      shouldInject: await shouldInjectContentScriptForTab(tab, {
        redirectEnabled: false,
        pageSelectionButtonSites: { 'example.com': true },
        doubleClickBlbSites: { 'example.com': true }
      }),
      contextMenu: await shouldShowBlbContextMenu(tab, 'John 3:16'),
      blbPaymentSensitive: BLBShared.isSensitiveSiteUrl('https://www.blueletterbible.org/payments/checkout'),
      blbTrustedHostname: BLBShared.isTrustedBibleRelatedHostname('blueletterbible.org'),
      blbPaymentScripts: contentScriptFilesForTab({ url: 'https://www.blueletterbible.org/payments/checkout' }, {
        redirectEnabled: false,
        pageSelectionButtonSites: { 'blueletterbible.org': true },
        doubleClickBlbSites: {}
      }),
      blbNormalScripts: contentScriptFilesForTab({ url: 'https://www.blueletterbible.org/kjv/jhn/3/16/' }, {
        redirectEnabled: false,
        pageSelectionButtonSites: { 'blueletterbible.org': true },
        doubleClickBlbSites: {}
      })
    };
  });
  expect(result.scripts).not.toContain('content.js');
  expect(result.shouldInject).toBe(false);
  expect(result.contextMenu).toBe(false);
  // BLB itself is trusted by hostname; URL-keyword suppression must not
  // disable the extension on its own Bible destination.
  expect(result.blbTrustedHostname).toBe(true);
  expect(result.blbPaymentSensitive).toBe(false);
  expect(result.blbPaymentScripts).toContain('content.js');
  expect(result.blbNormalScripts).toContain('content.js');
});

test('numbered prose after a one-chapter-book verse is not parsed as another verse', async ({ extensionWorker }) => {
  const parsed = await extensionWorker.evaluate(() => {
    const text = [
      'Romans 16:24', '1 Corinthians 16:23', '2 Corinthians 13:14',
      'Galatians 6:18', 'Ephesians 6:24', 'Philippians 4:23',
      'Colossians 4:18', '1 Thessalonians 5:28', '2 Thessalonians 3:18',
      '1 Timothy 6:21', '2 Timothy 4:22', 'Titus 3:15', 'Philemon 25',
      '3. The Ancient Church Often Accepted Paul as the Author',
      'The Eastern church especially associated Hebrews with Paul.'
    ].join('\n');
    return resolveBibleReferenceText(text)
      .map(ref => [ref.book.toLowerCase(), ref.chapter, ref.from, ref.to]);
  });
  expect(parsed).toContainEqual(['philemon', 1, 25, 25]);
  expect(parsed).not.toContainEqual(['philemon', 1, 3, 3]);
});

test('Facebook-style DOM range extraction preserves all block-separated references before MultiVerse parsing', async ({ context, extensionWorker }) => {
  const page = await context.newPage();
  await page.setContent(`
    <article id="post">
      <div>Acts 16:1-3</div>
      <div>Romans 16:21</div>
      <div>1 Corinthians 4:17</div>
      <div>Philippians 2:19-22</div>
      <div>Colossians 1:1</div>
    </article>
    <div class="x14z9mp xat24cr x1lziwak x1vvkbs xtlvy1s x126k92a" id="post2">
      <div dir="auto" style="text-align:start">Romans 16:24</div>
      <div dir="auto" style="text-align:start">1 Corinthians 16:23</div>
      <div dir="auto" style="text-align:start">2 Corinthians 13:14</div>
      <div dir="auto" style="text-align:start">Galatians 6:18</div>
      <div dir="auto" style="text-align:start">Ephesians 6:24</div>
      <div dir="auto" style="text-align:start">Philippians 4:23</div>
      <div dir="auto" style="text-align:start">Colossians 4:18</div>
      <div dir="auto" style="text-align:start">1 Thessalonians 5:28</div>
      <div dir="auto" style="text-align:start">2 Thessalonians 3:18</div>
      <div dir="auto" style="text-align:start">1 Timothy 6:21</div>
      <div dir="auto" style="text-align:start">2 Timothy 4:22</div>
      <div dir="auto" style="text-align:start">Titus 3:15</div>
      <div dir="auto" style="text-align:start">Philemon 25</div>
      <div dir="auto" style="text-align:start">3. The Ancient Church Often Accepted Paul as the Author</div>
      <div dir="auto" style="text-align:start">The Eastern church especially associated Hebrews with Paul.</div>
    </article>`);
  const selected = await page.evaluate(() => {
    const blockTags = new Set(['ADDRESS','ARTICLE','ASIDE','BLOCKQUOTE','DIV','DL','DT','DD','FIELDSET','FIGCAPTION','FIGURE','FOOTER','FORM','H1','H2','H3','H4','H5','H6','HEADER','LI','MAIN','NAV','OL','P','PRE','SECTION','TABLE','TR','UL']);
    const extract = element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const pieces = [];
      const walk = node => {
        if (node.nodeType === Node.TEXT_NODE) { pieces.push(node.nodeValue || ''); return; }
        if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
        if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') { pieces.push('\n'); return; }
        const isBlock = node.nodeType === Node.ELEMENT_NODE && blockTags.has(node.tagName);
        if (isBlock && pieces.length && !String(pieces[pieces.length - 1]).endsWith('\n')) pieces.push('\n');
        for (const child of node.childNodes) walk(child);
        if (isBlock && pieces.length && !String(pieces[pieces.length - 1]).endsWith('\n')) pieces.push('\n');
      };
      walk(range.cloneContents());
      return pieces.join('').replace(/\u00a0/g, ' ').replace(/[ \\t]*\n[ \\t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    };
    return [extract(document.querySelector('#post')), extract(document.querySelector('#post2'))];
  });
  const parsed = await extensionWorker.evaluate(texts => texts.map(text =>
    extractBibleRefsFromSelectedTextUncached(normalizeSelectedScriptureText(text))
      .map(ref => [ref.book, ref.chapter, ref.from, ref.to])
  ), selected);
  expect(parsed[0]).toEqual([
    ['acts', 16, 1, 3], ['romans', 16, 21, 21],
    ['1 corinthians', 4, 17, 17], ['philippians', 2, 19, 22],
    ['colossians', 1, 1, 1]
  ]);
  expect(parsed[1]).toEqual([
    ['romans', 16, 24, 24], ['1 corinthians', 16, 23, 23],
    ['2 corinthians', 13, 14, 14], ['galatians', 6, 18, 18],
    ['ephesians', 6, 24, 24], ['philippians', 4, 23, 23],
    ['colossians', 4, 18, 18], ['1 thessalonians', 5, 28, 28],
    ['2 thessalonians', 3, 18, 18], ['1 timothy', 6, 21, 21],
    ['2 timothy', 4, 22, 22], ['titus', 3, 15, 15], ['philemon', 1, 25, 25]
  ]);
  await page.close();
});

test('mixed reference selection keeps the paired Timothy book shorthand visible for explicit handling', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => {
    const text = 'Acts 16:1-3\nRomans 16:21\n1 Corinthians 4:17\nPhilippians 2:19-22\nColossians 1:1\n1 & 2 Timothy';
    const wholeBooks = getSelectedWholeBookReferencesFromMixedText(text);
    return {
      verseRefs: extractBibleRefsFromSelectedTextUncached(normalizeSelectedScriptureText(text))
        .map(ref => [ref.book, ref.chapter, ref.from, ref.to]),
      wholeBooks: wholeBooks.map(ref => [ref.book, ref.chapter, ref.from, ref.to]),
      normalized: normalizeSelectedScriptureText(text)
    };
  });
  expect(result.verseRefs).toEqual([
    ['acts', 16, 1, 3], ['romans', 16, 21, 21],
    ['1 corinthians', 4, 17, 17], ['philippians', 2, 19, 22],
    ['colossians', 1, 1, 1]
  ]);
  expect(result.normalized).toContain('1 & 2 Timothy');
  expect(result.wholeBooks.length).toBeGreaterThan(0);
  expect(result.wholeBooks[0][0]).toBe('1 timothy');
  expect(result.wholeBooks.some(ref => ref[0] === '2 timothy')).toBe(true);
  expect(result.wholeBooks.filter(ref => ref[0] === '1 timothy').map(ref => ref[1]))
    .toEqual(Array.from({length: 6}, (_, index) => index + 1));
  expect(result.wholeBooks.filter(ref => ref[0] === '2 timothy').map(ref => ref[1]))
    .toEqual(Array.from({length: 4}, (_, index) => index + 1));
});



test('paired 1 & 2 Timothy whole-book shorthand reaches the final MultiVerse POST with every chapter', async ({ context, extensionWorker }) => {
  const submittedPayloads = [];
  await context.route('https://www.blueletterbible.org/**', route => {
    if (route.request().method() === 'POST') {
      submittedPayloads.push(new URLSearchParams(route.request().postData() || '').get('mvText') || '');
    }
    return route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>MultiVerse test fixture</title></head><body>MultiVerse fixture</body></html>'
    });
  });

  const selectedText = [
    'Acts 16:1-3',
    'Romans 16:21',
    '1 Corinthians 4:17',
    'Philippians 2:19-22',
    'Colossians 1:1',
    '1 & 2 Timothy'
  ].join('\n');

  await extensionWorker.evaluate(async text => {
    await openSelectedPdfBibleRefs(text, {activeIfNew:true, activateExisting:true});
  }, selectedText);

  // This selection expands to 206 verses, so it must generate two POST batches.
  // Wait for both handoff pages to submit before asserting cross-batch coverage.
  await expect.poll(() => submittedPayloads.length, { timeout: 15000 }).toBeGreaterThanOrEqual(2);

  const postedRefs = submittedPayloads
    .flatMap(payload => payload.split(';'))
    .map(reference => reference.trim().toLowerCase())
    .filter(Boolean);

  // Check the actual outbound MultiVerse payload, not just the parser helper:
  // the five explicit verse references and all ten whole-book chapter ranges
  // must survive the selection-to-POST path.
  for (const reference of [
    'acts 16:1-3',
    'romans 16:21',
    '1 corinthians 4:17',
    'philippians 2:19-22',
    'colossians 1:1'
  ]) {
    expect(postedRefs, 'missing explicit reference: ' + reference).toContain(reference);
  }

  const chapterVerseCounts = {
    '1 timothy': [20, 15, 16, 16, 25, 21],
    '2 timothy': [18, 26, 17, 22]
  };
  // The 200-verse MultiVerse cap can split a chapter across two POST batches.
  // Verify coverage of every verse rather than requiring each chapter to be
  // serialized as one unsplit range in a single batch.
  const postedRanges = postedRefs.map(reference => {
    const match = /^(.*?) (\d+):(\d+)-(\d+)$/.exec(reference);
    return match && {
      book: match[1],
      chapter: Number(match[2]),
      from: Number(match[3]),
      to: Number(match[4])
    };
  }).filter(Boolean);
  for (const [book, verseCounts] of Object.entries(chapterVerseCounts)) {
    for (let index = 0; index < verseCounts.length; index++) {
      const chapter = index + 1;
      const lastVerse = verseCounts[index];
      for (let verse = 1; verse <= lastVerse; verse++) {
        const covered = postedRanges.some(range =>
          range.book === book &&
          range.chapter === chapter &&
          range.from <= verse &&
          range.to >= verse
        );
        expect(covered, `missing whole-book verse: ${book} ${chapter}:${verse}`).toBe(true);
      }
    }
  }
});

test('Facebook reference selections survive canonical MultiVerse expansion through final selected verses', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => {
    const facebookText = [
      'Romans 16:24', '1 Corinthians 16:23', '2 Corinthians 13:14',
      'Galatians 6:18', 'Ephesians 6:24', 'Philippians 4:23',
      'Colossians 4:18', '1 Thessalonians 5:28', '2 Thessalonians 3:18',
      '1 Timothy 6:21', '2 Timothy 4:22', 'Titus 3:15', 'Philemon 25',
      '3. The Ancient Church Often Accepted Paul as the Author',
      'The Eastern church especially associated Hebrews with Paul.'
    ].join('\n');
    const explicit = extractBibleRefsFromSelectedTextUncached(normalizeSelectedScriptureText(facebookText));
    const expanded = expandMultiVerseRefsToVerses(explicit);
    const finalVerseRefs = [
      ['2 corinthians', 13, 14], ['colossians', 4, 18],
      ['2 timothy', 4, 22], ['titus', 3, 15]
    ];
    const canonicalBooks = Object.fromEntries(BOOKS.map(book => [book.name.toLowerCase(), book]));
    const finalVerses = finalVerseRefs.map(([bookName, chapter, verse]) => {
      const book = canonicalBooks[bookName];
      return {book:book.name, bookNumber:book.bookNumber, chapter, from:verse, to:verse, version:'kjv'};
    });
    const explicitRefs = explicit.map(ref => [ref.book, ref.chapter, ref.from, ref.to]);
    const expandedFinals = finalVerseRefs.map(([bookName, chapter, verse]) =>
      expanded.some(ref => ref.book.toLowerCase() === bookName && ref.chapter === chapter && ref.from === verse)
    );
    const caseA = [
      'Acts 16:1-3', 'Romans 16:21', '1 Corinthians 4:17',
      'Philippians 2:19-22', 'Colossians 1:1', '1 & 2 Timothy'
    ].join('\n');
    const caseARefs = extractBibleRefsFromSelectedTextUncached(normalizeSelectedScriptureText(caseA));
    const caseAWholeBooks = getSelectedWholeBookReferencesFromMixedText(caseA);
    const caseAExpanded = expandMultiVerseRefsToVerses([...caseARefs, ...caseAWholeBooks]);
    return {
      explicitRefs,
      expandedCount: expanded.length,
      expandedFinals,
      finalVerses: finalVerses.map(ref => [ref.book, ref.chapter, ref.from]),
      caseARefs: caseARefs.map(ref => [ref.book, ref.chapter, ref.from, ref.to]),
      timothyChapters: {
        first: [...new Set(caseAExpanded.filter(ref => ref.book.toLowerCase() === '1 timothy').map(ref => ref.chapter))],
        second: [...new Set(caseAExpanded.filter(ref => ref.book.toLowerCase() === '2 timothy').map(ref => ref.chapter))]
      },
      maxBatchCount: Math.ceil(caseAExpanded.length / BLB_MULTIVERSE_MAX_VERSES),
      hasTrailingProse: facebookText.includes('associated Hebrews with Paul')
    };
  });
  expect(result.explicitRefs).toHaveLength(13);
  expect(result.explicitRefs.map(ref => ref[0])).toEqual([
    'romans', '1 corinthians', '2 corinthians', 'galatians', 'ephesians',
    'philippians', 'colossians', '1 thessalonians', '2 thessalonians',
    '1 timothy', '2 timothy', 'titus', 'philemon'
  ]);
  expect(result.expandedFinals).toEqual([true, true, true, true]);
  expect(result.hasTrailingProse).toBe(true);
  expect(result.caseARefs).toEqual([
    ['acts', 16, 1, 3], ['romans', 16, 21, 21],
    ['1 corinthians', 4, 17, 17], ['philippians', 2, 19, 22],
    ['colossians', 1, 1, 1]
  ]);
  expect(result.timothyChapters.first).toEqual([1, 2, 3, 4, 5, 6]);
  expect(result.timothyChapters.second).toEqual([1, 2, 3, 4]);
  expect(result.maxBatchCount).toBeGreaterThan(1);
});


test('all reference orders preserve the middle selection through parsing and final MultiVerse POST', async ({ context, extensionWorker }) => {
  const submittedPayloads = [];
  await context.route('https://www.blueletterbible.org/**', route => {
    if (route.request().method() === 'POST') {
      submittedPayloads.push(new URLSearchParams(route.request().postData() || '').get('mvText') || '');
    }
    return route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>MultiVerse test fixture</title></head><body>MultiVerse fixture</body></html>'
    });
  });

  const permutations = [
    ['Romans 16:21', '1 Corinthians 4:17', 'Philippians 2:19-22'],
    ['Romans 16:21', 'Philippians 2:19-22', '1 Corinthians 4:17'],
    ['1 Corinthians 4:17', 'Romans 16:21', 'Philippians 2:19-22'],
    ['1 Corinthians 4:17', 'Philippians 2:19-22', 'Romans 16:21'],
    ['Philippians 2:19-22', 'Romans 16:21', '1 Corinthians 4:17'],
    ['Philippians 2:19-22', '1 Corinthians 4:17', 'Romans 16:21']
  ];
  const expectedByReference = {
    'Romans 16:21': ['romans', 16, 21, 21],
    '1 Corinthians 4:17': ['1 corinthians', 4, 17, 17],
    'Philippians 2:19-22': ['philippians', 2, 19, 22]
  };
  const expectedByPermutation = permutations.map(lines =>
    lines.map(reference => expectedByReference[reference])
  );

  const parsed = await extensionWorker.evaluate(cases => cases.map(lines => {
    const refs = extractBibleRefsFromSelectedTextUncached(normalizeSelectedScriptureText(lines.join('\n')));
    const expanded = expandMultiVerseRefsToVerses(refs);
    return {
      refs: refs.map(ref => [ref.book, ref.chapter, ref.from, ref.to]),
      expanded: expanded.map(ref => [ref.book, ref.chapter, ref.from])
    };
  }), permutations);

  for (let i = 0; i < parsed.length; i++) {
    const expected = expectedByPermutation[i];
    expect(parsed[i].refs, 'parser permutation ' + i).toEqual(expected);
    for (const [book, chapter, from, to] of expected) {
      for (let verse = from; verse <= to; verse++) {
        expect(parsed[i].expanded, 'expanded permutation ' + i).toContainEqual([book, chapter, verse]);
      }
    }
  }

  const submitted = await extensionWorker.evaluate(async () => {
    const refs = extractBibleRefsFromSelectedTextUncached(normalizeSelectedScriptureText(
      'Philippians 2:19-22\nRomans 16:21\n1 Corinthians 4:17'
    ));
    return openBlbMultiVerseRefs(refs, true);
  });
  expect(submitted?.ok, JSON.stringify(submitted)).toBe(true);
  expect(submitted?.count).toBe(6);
  await expect.poll(() => submittedPayloads.length, { timeout: 15000 }).toBeGreaterThan(0);

  const postRefs = submittedPayloads.flatMap(payload => payload.split(';').map(item => item.trim().toLowerCase()));
  expect(postRefs).toContain('romans 16:21');
  expect(postRefs).toContain('1 corinthians 4:17');
  expect(postRefs).toContain('philippians 2:19-22');
});


test('Chrome Web Store is classified as sensitive and excluded from content-script injection', async ({extensionWorker}) => {
  const result = await extensionWorker.evaluate(async () => {
    const tab = {
      id:987655,
      url:'https://chromewebstore.google.com/detail/example-extension',
      title:'Chrome Web Store'
    };
    const settings = {
      redirectEnabled:true,
      pageSelectionButtonSites:{'chromewebstore.google.com':true},
      doubleClickBlbSites:{'chromewebstore.google.com':true}
    };
    return {
      scripts:contentScriptFilesForTab(tab, settings),
      shouldInject:await shouldInjectContentScriptForTab(tab, settings),
      contextMenu:await shouldShowBlbContextMenu(tab, 'John 3:16'),
      hostnameBlocked:BLBShared.isSensitiveSiteHostname('chromewebstore.google.com'),
      urlBlocked:BLBShared.isSensitiveSiteUrl(tab.url),
      legacyStoreBlocked:BLBShared.isSensitiveSiteUrl('https://chrome.google.com/webstore/detail/example')
    };
  });
  expect(result.scripts).toEqual([]);
  expect(result.shouldInject).toBe(false);
  expect(result.contextMenu).toBe(false);
  expect(result.hostnameBlocked).toBe(true);
  expect(result.urlBlocked).toBe(true);
  expect(result.legacyStoreBlocked).toBe(true);
});


test('persistent registrations exclude every hostname rejected by the shared sensitive-host classifier', async ({extensionWorker}) => {
  const result = await extensionWorker.evaluate(() => {
    const curatedHosts = BLBShared.sensitiveSiteDomainSuffixes;
    const derivedHosts = [
      'example.ru',
      'portal.example.gov.in',
      'patient.healthcare-example.test',
      'account.bank-example.test'
    ];
    const hosts = [
      ...curatedHosts,
      ...curatedHosts.map(host => 'portal.' + host),
      ...derivedHosts
    ];
    return hosts.map(host => ({
      host,
      classifiedSensitive: BLBShared.isSensitiveSiteHostname(host),
      exclusions: sensitiveUrlExclusionPatternsForMatchPattern('https://' + host + '/*')
    }));
  });

  expect(result.length).toBeGreaterThan(0);
  for (const item of result) {
    expect(item.classifiedSensitive, item.host).toBe(true);
    expect(item.exclusions, item.host).toContain('https://' + item.host + '/*');
  }
});


test('generic subdomain-only sensitive suffixes honor exact hostname exclusions', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => ({
    suffixes: BLBShared.sensitiveSiteSubdomainSuffixes,
    exclusions: BLBShared.sensitiveSiteHostnameExclusions,
    root: BLBShared.isSensitiveSiteHostname('brave.com'),
    www: BLBShared.isSensitiveSiteHostname('www.brave.com'),
    subdomain: BLBShared.isSensitiveSiteHostname('account.brave.com'),
    nestedSubdomain: BLBShared.isSensitiveSiteHostname('a.b.account.brave.com'),
    trailingDot: BLBShared.isSensitiveSiteHostname('account.brave.com.'),
    urlInput: BLBShared.isSensitiveSiteHostname('https://account.brave.com/path'),
    urlWithPort: BLBShared.isSensitiveSiteHostname('https://account.brave.com:443/path'),
    search: BLBShared.isSensitiveSiteHostname('search.brave.com'),
    searchUrl: BLBShared.isSensitiveSiteUrl('https://search.brave.com/search?q=KJV'),
    wwwSearch: BLBShared.isSensitiveSiteHostname('www.search.brave.com'),
    uppercaseSearch: BLBShared.isSensitiveSiteHostname('SEARCH.BRAVE.COM'),
    trailingDotSearch: BLBShared.isSensitiveSiteHostname('search.brave.com.'),
    lookalikePrefix: BLBShared.isSensitiveSiteHostname('notbrave.com'),
    lookalikeSuffix: BLBShared.isSensitiveSiteHostname('brave.com.example'),
    unrelated: BLBShared.isSensitiveSiteHostname('example.com')
  }));
  expect(result).toEqual({
    suffixes:['brave.com'],
    exclusions:['search.brave.com'],
    root:false,
    www:true,
    subdomain:true,
    nestedSubdomain:true,
    trailingDot:true,
    urlInput:true,
    urlWithPort:true,
    search:false,
    searchUrl:false,
    wwwSearch:true,
    uppercaseSearch:false,
    trailingDotSearch:false,
    lookalikePrefix:false,
    lookalikeSuffix:false,
    unrelated:false
  });
});

test('sensitive hostname suffix index preserves every curated suffix and rejects lookalikes', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => {
    const suffixes = BLBShared.sensitiveSiteDomainSuffixes;
    return {
      exactMatches: suffixes.every(domain => BLBShared.isSensitiveSiteHostname(domain)),
      subdomainMatches: suffixes.every(domain => BLBShared.isSensitiveSiteHostname('portal.' + domain)),
      lookalikes: [
        'notgithub.com',
        'example.gov.com',
        'github.com.evil.test',
        'example.ru.com',
        'notbank.com',
        'notchase.com'
      ].map(host => BLBShared.isSensitiveSiteHostname(host))
    };
  });

  expect(result.exactMatches).toBe(true);
  expect(result.subdomainMatches).toBe(true);
  expect(result.lookalikes).toEqual([false, false, false, false, false, false]);
});


test('sensitive URL classification reuses only the last exact URL and reclassifies navigation changes', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => {
    const NativeURL = globalThis.URL;
    let constructions = 0;
    globalThis.URL = class CountingURL extends NativeURL {
      constructor(...args) {
        super(...args);
        constructions++;
      }
    };
    try {
      const first = BLBShared.isSensitiveSiteUrl('https://example.com/account/profile');
      const afterFirst = constructions;
      const repeated = BLBShared.isSensitiveSiteUrl('https://example.com/account/profile');
      const afterRepeated = constructions;
      const changed = BLBShared.isSensitiveSiteUrl('https://example.com/payments');
      const afterChanged = constructions;
      return {first, repeated, changed, afterFirst, afterRepeated, afterChanged};
    } finally {
      globalThis.URL = NativeURL;
    }
  });

  expect(result).toEqual({
    first: false,
    repeated: false,
    changed: true,
    afterFirst: 1,
    afterRepeated: 1,
    afterChanged: 2
  });
});


test('requested Google services are explicitly classified as sensitive', async ({ extensionWorker }) => {
  const domains = ["translate.google.com","maps.google.com","earth.google.com","photos.google.com","console.cloud.google.com","cloud.google.com","developers.google.com","ads.google.com","admin.google.com","workspace.google.com","support.google.com","tagmanager.google.com","payments.google.com","pay.google.com","wallet.google.com","passwords.google.com","families.google.com"];
  const result = await extensionWorker.evaluate(domains => domains.map(domain => ({
    domain,
    exact: BLBShared.isSensitiveSiteHostname(domain),
    subdomain: BLBShared.isSensitiveSiteHostname('portal.' + domain),
    url: BLBShared.isSensitiveSiteUrl('https://' + domain + '/')
  })), domains);
  expect(result).toEqual(domains.map(domain => ({domain, exact:true, subdomain:true, url:true})));
});


test('sensitive-site classifier blocks IRCTC and URLs containing Tamil markers', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => ({
    irctc: BLBShared.isSensitiveSiteHostname('irctc.co.in'),
    irctcWww: BLBShared.isSensitiveSiteHostname('www.irctc.co.in'),
    irctcSubdomain: BLBShared.isSensitiveSiteHostname('www.booking.irctc.co.in'),
    irctcUrl: BLBShared.isSensitiveSiteUrl('https://www.irctc.co.in/nget/train-search'),
    tamilPath: BLBShared.isSensitiveSiteUrl('https://example.com/tamil'),
    tamilCaseInsensitive: BLBShared.isSensitiveSiteUrl('https://example.com/TaMiL/page'),
    tamizhQuery: BLBShared.isSensitiveSiteUrl('https://example.com/search?q=tamizh'),
    tamilFragment: BLBShared.isSensitiveSiteUrl('https://example.com/page#tamil-content'),
    unrelated: BLBShared.isSensitiveSiteUrl('https://example.com/account/profile')
  }));

  expect(result).toEqual({
    irctc: true,
    irctcWww: true,
    irctcSubdomain: true,
    irctcUrl: true,
    tamilPath: true,
    tamilCaseInsensitive: true,
    tamizhQuery: true,
    tamilFragment: true,
    unrelated: false
  });
});


test('trusted Bible-related hostnames bypass sensitive URL keyword suppression', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => {
    const trusted = ['bible.example', 'christian.example', 'church.example', 'grace.example', 'faith.example'];
    const sensitivePaths = trusted.map(host => BLBShared.isSensitiveSiteUrl('https://' + host + '/account/payments?next=medical'));
    const sensitiveTamil = trusted.map(host => BLBShared.isSensitiveSiteUrl('https://' + host + '/tamil/resources'));
    return {
      trusted: trusted.map(host => BLBShared.isTrustedBibleRelatedHostname(host)),
      sensitivePaths,
      sensitiveTamil,
      ordinarySensitive: BLBShared.isSensitiveSiteUrl('https://example.com/account/payments?next=medical'),
      stillSensitiveProvider: BLBShared.isSensitiveSiteUrl('https://mychart.com/account/profile')
    };
  });
  expect(result.trusted).toEqual([true, true, true, true, true]);
  expect(result.sensitivePaths).toEqual([false, false, false, false, false]);
  expect(result.sensitiveTamil).toEqual([false, false, false, false, false]);
  expect(result.ordinarySensitive).toBe(true);
  expect(result.stillSensitiveProvider).toBe(true);
  // The general `bible` keyword already covers the Blue Letter Bible hostname.
  expect(await extensionWorker.evaluate(() =>
    BLBShared.trustedHostnameKeywords.includes('blueletterbible')
  )).toBe(false);
  expect(await extensionWorker.evaluate(() =>
    BLBShared.isTrustedBibleRelatedHostname('www.blueletterbible.org')
  )).toBe(true);
});

test('general Christian hostname fragments include Mid-Acts, Baptist, and apostle prefixes', async ({ extensionWorker }) => {
  const keywords = ['midacts', 'bapti', 'apost', 'gospel', 'jesus', 'christ', 'lord', 'salvation', 'peace', 'jehovah', 'scripture', 'biblical', 'ministry', 'disciple', 'messiah', 'calvary', 'chapel'];
  const result = await extensionWorker.evaluate(keywords => keywords.map(keyword => {
    const hostname = keyword + '.example';
    return {
      keyword,
      trusted: BLBShared.isTrustedBibleRelatedHostname(hostname),
      sensitiveUrl: BLBShared.isSensitiveSiteUrl('https://' + hostname + '/account/payments?next=medical')
    };
  }), keywords);

  expect(result).toEqual(keywords.map(keyword => ({
    keyword,
    trusted: true,
    sensitiveUrl: false
  })));
  expect(await extensionWorker.evaluate(() => ({
    christian: BLBShared.isTrustedBibleRelatedHostname('christian.example'),
    christianity: BLBShared.isTrustedBibleRelatedHostname('christianity.example'),
    disciples: BLBShared.isTrustedBibleRelatedHostname('disciples.example'),
    apostolic: BLBShared.isTrustedBibleRelatedHostname('apostolic.example'),
    unrelated: BLBShared.isTrustedBibleRelatedHostname('example.com')
  }))).toEqual({christian:true, christianity:true, disciples:true, apostolic:true, unrelated:false});
});

test('dynamic registration pre-injection exclusions follow the shared hostname and URL-keyword policy', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => ({
    ordinary: sensitiveUrlExclusionPatternsForMatchPattern('https://example.com/*'),
    trustedBible: sensitiveUrlExclusionPatternsForMatchPattern('https://bible.example/*'),
    trustedFaith: sensitiveUrlExclusionPatternsForMatchPattern('https://faith.example/*'),
    trustedButCuratedSensitive: sensitiveUrlExclusionPatternsForMatchPattern('https://bible.chase.com/*'),
    wildcardSubdomainOnly: sensitiveUrlExclusionPatternsForMatchPattern('https://*.brave.com/*'),
    wildcardOrdinary: sensitiveUrlExclusionPatternsForMatchPattern('https://*.example.com/*'),
    wildcardExactExclusion: sensitiveUrlExclusionPatternsForMatchPattern('https://*.search.brave.com/*'),
    wildcardTrustedBible: sensitiveUrlExclusionPatternsForMatchPattern('https://*.bible.example/*'),
    wildcardCuratedSensitive: sensitiveUrlExclusionPatternsForMatchPattern('https://*.chase.com/*'),
    exactSearchHost: sensitiveUrlExclusionPatternsForMatchPattern('https://search.brave.com/*'),
    childSearchHost: sensitiveUrlExclusionPatternsForMatchPattern('https://www.search.brave.com/*'),
    exactSearchPattern: originPatternForUrl('https://search.brave.com/'),
    childSearchPattern: originPatternForUrl('https://www.search.brave.com/'),
    invalid: sensitiveUrlExclusionPatternsForMatchPattern('file:///*.pdf')
  }));
  expect(result.ordinary.length).toBeGreaterThan(0);
  expect(result.ordinary).toContain('https://example.com/*/payments*');
  expect(result.ordinary).toContain('https://example.com/*tamil*');
  expect(result.trustedBible).toEqual([]);
  expect(result.trustedFaith).toEqual([]);
  // Trusted Bible-related names bypass URL-keyword suppression, but the
  // shared classifier still treats curated sensitive hostnames as sensitive.
  expect(result.trustedButCuratedSensitive).toContain('https://bible.chase.com/*');
  // A broad wildcard registration is failed closed when any covered child
  // hostname is sensitive. Exact-host exceptions remain usable through exact
  // origin registrations; they must not exempt sensitive descendants.
  expect(result.wildcardSubdomainOnly).toContain('https://*.brave.com/*');
  expect(result.wildcardOrdinary).toContain('https://*.example.com/*/payments*');
  expect(result.wildcardOrdinary).not.toContain('https://*.example.com/*');
  expect(result.wildcardExactExclusion).toContain('https://*.search.brave.com/*');
  expect(result.wildcardTrustedBible).toEqual([]);
  expect(result.wildcardCuratedSensitive).toContain('https://*.chase.com/*');
  expect(result.exactSearchHost).not.toContain('https://search.brave.com/*');
  expect(result.childSearchHost).toContain('https://www.search.brave.com/*');
  expect(result.exactSearchPattern).toBe('https://search.brave.com/*');
  expect(result.childSearchPattern).toBe('https://www.search.brave.com/*');
  expect(result.invalid).toEqual([]);
});


test('persistent host registrations exclude sensitive path and query URLs before script execution', async ({
  page, extensionStorage, extensionWorker
}) => {
  const normalUrl = 'https://example.com/ordinary-script-exclusion-check/';
  const sensitiveUrls = [
    'https://example.com/medical-records/overview/',
    'https://example.com/account/medical-records/overview/',
    'https://example.com/MEDICAL-RECORDS/overview/',
    'https://example.com/account/?topic=tax',
    'https://example.com/account/?topic=tax%20claim',
    'https://example.com/account/?topic=medical%20record',
    'https://example.com/account/?topic=medical+record',
    'https://example.com/articles/tamil-content/'
  ];
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {}
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Registration exclusion fixture</title></head><body>John 3:16</body></html>'
  }));

  const hasContentScriptExecuted = async url => extensionWorker.evaluate(async targetUrl => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(item => item.url === targetUrl);
    if (!Number.isInteger(tab?.id)) return null;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => window.__blbSuiteContentScriptFileExecutedV3 === true
    });
    return result?.result === true;
  }, url);

  await page.goto(normalUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => hasContentScriptExecuted(normalUrl), { timeout: 15000 }).toBe(true);

  for (const ordinaryPath of ['syntax', 'label', 'hospitality', 'clinical', 'medicalization']) {
    const ordinaryFalsePositiveUrl = 'https://example.com/' + ordinaryPath + '/';
    await page.goto(ordinaryFalsePositiveUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => hasContentScriptExecuted(ordinaryFalsePositiveUrl), { timeout: 10000 }).toBe(true);
  }

  const registrations = await extensionWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  const registration = registrations.find(item => (item.matches || []).includes('https://example.com/*'));
  expect(registration, 'example.com dynamic registration should exist').toBeTruthy();
  expect(registration.excludeMatches).toContain('https://example.com/*/medical-*');
  expect(registration.excludeMatches).toContain('https://example.com/medical-*/*');
  expect(registration.excludeMatches).toContain('https://example.com/*/medical-*/*');
  expect(registration.excludeMatches).toContain('https://example.com/*/MEDICAL-*');
  expect(registration.excludeMatches).toContain('https://example.com/*=medical-*');
  expect(registration.excludeMatches).toContain('https://example.com/*=tax');
  expect(registration.excludeMatches).toContain('https://example.com/*tamil*');
  expect(registration.excludeMatches).toContain('https://example.com/*tamizh*');

  for (const sensitiveUrl of sensitiveUrls) {
    await page.goto(sensitiveUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => hasContentScriptExecuted(sensitiveUrl), {
      message: 'content script must not execute on ' + sensitiveUrl,
      timeout: 5000
    }).toBe(false);
  }

  await page.goto(normalUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => hasContentScriptExecuted(normalUrl), { timeout: 10000 }).toBe(true);
});

test('registration reconciliation upgrades existing isolated and MAIN-world registrations', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled: false,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {},
    redirectEnabled: false
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());

  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {},
    redirectEnabled: false
  });

  await extensionWorker.evaluate(async () => {
    const registrations = [
      {
        pattern: 'https://example.com/*',
        files: BLB_CONTENT_SCRIPT_FILES,
        id: runtimeContentScriptIdForPattern('https://example.com/*')
      },
      {
        pattern: 'https://www.gotquestions.org/*',
        files: BLB_CONTENT_SCRIPT_FILES,
        id: runtimeContentScriptIdForPattern('https://www.gotquestions.org/*')
      }
    ];
    const mainId = registrations[1].id + '-main-world';
    await chrome.scripting.unregisterContentScripts({ids:[
      registrations[0].id,
      registrations[1].id,
      mainId
    ]}).catch(() => {});
    for (const item of registrations) {
      await chrome.scripting.registerContentScripts([{
        id: item.id,
        matches: [item.pattern],
        js: item.files,
        runAt: 'document_start',
        persistAcrossSessions: true
      }]);
    }
    await chrome.scripting.registerContentScripts([{
      id: mainId,
      matches: [registrations[1].pattern],
      js: ['redirect-christianity-main-world.js'],
      runAt: 'document_start',
      world: 'MAIN',
      persistAcrossSessions: true
    }]);
    await reconcileRuntimeContentScriptRegistrations();
  });

  const registrations = await extensionWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  const isolated = registrations.find(item => (item.matches || []).includes('https://example.com/*'));
  const christianity = registrations.find(item => (item.matches || []).includes('https://www.gotquestions.org/*') &&
    !(item.world === 'MAIN'));
  const mainWorld = registrations.find(item => String(item.id || '').endsWith('-main-world') &&
    (item.matches || []).includes('https://www.gotquestions.org/*'));

  expect(isolated?.excludeMatches).toContain('https://example.com/*/medical-*');
  expect(christianity?.excludeMatches).toContain('https://www.gotquestions.org/*/medical-*');
  expect(mainWorld?.excludeMatches).toContain('https://www.gotquestions.org/*/medical-*');
});

test('optional MAIN-world click guard also excludes sensitive URL paths', async ({
  page, extensionStorage, extensionWorker
}) => {
  const ordinaryUrl = 'https://www.gotquestions.org/ordinary-article/';
  const sensitiveUrl = 'https://www.gotquestions.org/medical-records/';

  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'gotquestions.org': true },
    doubleClickBlbSites: {},
    redirectEnabled: false
  });
  await page.route('https://www.gotquestions.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><body>John 3:16</body></html>'
  }));

  const mainWorldGuardInstalled = async url => extensionWorker.evaluate(async targetUrl => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(item => item.url === targetUrl);
    if (!Number.isInteger(tab?.id)) return null;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: () => window.__blbSourcePassageClickGuardInstalled === true
    });
    return result?.result === true;
  }, url);

  await page.goto(ordinaryUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => mainWorldGuardInstalled(ordinaryUrl), { timeout: 15000 }).toBe(true);

  const registrations = await extensionWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  const mainRegistration = registrations.find(item => String(item.id || '').endsWith('-main-world') &&
    (item.matches || []).includes('https://www.gotquestions.org/*'));
  expect(mainRegistration).toBeTruthy();
  expect(mainRegistration.excludeMatches).toContain('https://www.gotquestions.org/*/medical-*');

  await page.goto(sensitiveUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => mainWorldGuardInstalled(sensitiveUrl), { timeout: 5000 }).toBe(false);

  await page.goto(ordinaryUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => mainWorldGuardInstalled(ordinaryUrl), { timeout: 10000 }).toBe(true);
});

test('global redirect-only registration still activates on ordinary paths and excludes sensitive paths', async ({
  page, extensionStorage, extensionWorker
}) => {
  const ordinaryUrl = 'https://example.com/stale-scripttagger/';
  const sensitiveUrl = 'https://example.com/stale-scripttagger/medical-records/';

  await extensionStorage.set({
    masterEnabled: true,
    redirectEnabled: false,
    pageSelectionButtonSites: {},
    doubleClickBlbSites: {}
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><body><a href="https://www.blueletterbible.org/kjv/jhn/3/16/" class="BLBST_a">John 3:16</a></body></html>'
  }));

  const redirectScriptLoaded = async url => extensionWorker.evaluate(async targetUrl => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(item => item.url === targetUrl);
    if (!Number.isInteger(tab?.id)) return null;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => globalThis.__blbSuiteScriptTaggerRedirectLoaded === true
    });
    return result?.result === true;
  }, url);

  // Start with an ordinary tab already open. Enabling redirects must then
  // register the origin asynchronously; reload only after that registration
  // settles so the next document receives the document_start script.
  await page.goto(ordinaryUrl, { waitUntil: 'domcontentloaded' });
  await extensionStorage.set({ redirectEnabled: true });
  await expect.poll(() => extensionWorker.evaluate(async () => {
    const registrations = await chrome.scripting.getRegisteredContentScripts();
    return registrations.some(item =>
      (item.matches || []).includes('https://example.com/*') &&
      item.js?.includes('redirect-scripttagger.js')
    );
  }), { timeout: 15000 }).toBe(true);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => redirectScriptLoaded(ordinaryUrl), { timeout: 15000 }).toBe(true);

  const registrations = await extensionWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  const registration = registrations.find(item => (item.matches || []).includes('https://example.com/*'));
  expect(registration).toBeTruthy();
  expect(registration.js).toContain('redirect-scripttagger.js');
  expect(registration.excludeMatches).toContain('https://example.com/*/medical-*');

  await page.goto(sensitiveUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => redirectScriptLoaded(sensitiveUrl), { timeout: 5000 }).toBe(false);

  await page.goto(ordinaryUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => redirectScriptLoaded(ordinaryUrl), { timeout: 10000 }).toBe(true);
});


test('trusted hostname fragments do not receive path/query exclusions', async ({ extensionStorage, extensionWorker }) => {
  const hosts = ['bible.example', 'christian.example', 'church.example', 'grace.example', 'faith.example'];
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: Object.fromEntries(hosts.map(host => [host, true])),
    doubleClickBlbSites: {}
  });
  const result = await extensionWorker.evaluate(hostnames => hostnames.map(host => ({
    host,
    sensitiveUrl: BLBShared.isSensitiveSiteUrl('https://' + host + '/account/payments?next=medical'),
    exclusions: sensitiveUrlExclusionPatternsForMatchPattern('https://' + host + '/*')
  })), hosts);
  for (const item of result) {
    expect(item.sensitiveUrl, item.host).toBe(false);
    expect(item.exclusions, item.host).toEqual([]);
  }
});
