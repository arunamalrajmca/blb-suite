const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('source-page collector parses, canonicalizes, and deduplicates linked Bible references', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'gotquestions.org': true },
    doubleClickBlbSites: {}
  });

  await context.route('https://www.gotquestions.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html><head><title>Got Questions fixture</title></head><body>
      <main>
        <h1>Fixture article</h1>
        <a href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a>
        <a href="https://www.blueletterbible.org/kjv/jhn/3/16/">Duplicate John 3:16</a>
        <a href="#" data-bible-ref-link="Romans_8:1|KJV">8:1</a>
        <a href="https://www.blueletterbible.org/search/search.cfm?Criteria=grace">Search grace</a>
      </main>
    </body></html>`
  }));
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>BLB fixture</title></head><body>BLB fixture</body></html>'
  }));

  await extensionWorker.evaluate(() => {
    globalThis.__blbSourceCollectorCapture = message => {
      if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
        void chrome.storage.local.set({ __blbTestSourceCollectorRefs: message.refs || [] });
      }
    };
    chrome.runtime.onMessage.addListener(globalThis.__blbSourceCollectorCapture);
  });

  await page.goto('https://www.gotquestions.org/fixture-article.html', { waitUntil: 'domcontentloaded' });
  const button = page.locator('#blb-suite-gotquestions-multiverse');
  await expect(button).toHaveText('Open Bible References in BLB');

  await button.click();

  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const saved = await chrome.storage.local.get({ __blbTestSourceCollectorRefs: [] });
    return saved.__blbTestSourceCollectorRefs.length;
  }), { timeout: 10000 }).toBe(2);

  const refs = await extensionWorker.evaluate(async () => {
    const saved = await chrome.storage.local.get({ __blbTestSourceCollectorRefs: [] });
    return saved.__blbTestSourceCollectorRefs.map(ref => ({
      book: ref.book,
      chapter: ref.chapter,
      from: ref.from,
      url: ref.url
    }));
  });
  expect(refs).toEqual([
    {
      book: 'john',
      chapter: 3,
      from: 16,
      url: 'https://www.blueletterbible.org/kjv/jhn/3/16/'
    },
    {
      book: 'romans',
      chapter: 8,
      from: 1,
      url: 'https://www.blueletterbible.org/kjv/rom/8/1/'
    }
  ]);
  await expect(page.locator('#blb-suite-gotquestions-multiverse-status'))
    .toContainText('Opening 2 Bible references in BLB MultiVerse');
});

test('DailyVerses shows its BLB references button only on non-homepage pages', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'dailyverses.net': true },
    doubleClickBlbSites: {}
  });

  await context.route('https://www.dailyverses.net/**', route => {
    const isHome = new URL(route.request().url()).pathname === '/';
    return route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: isHome
        ? '<!doctype html><html><head><title>DailyVerses home</title></head><body><a href="/faith">Faith</a><a href="/mark/11/24">Mark 11:24</a></body></html>'
        : `<!doctype html><html><head><title>DailyVerses topic</title></head><body>
            <main>
              <h1>Bible Verses about Faith</h1>
              <p>Therefore I tell you, whatever you ask for in prayer...</p>
              <a href="/mark/11/24">Mark 11:24</a>
              <a href="/ephesians/3/16-17">Ephesians 3:16-17</a>
              <a href="/hebrews/11/6">Hebrews 11:6</a>
              <a href="/topics/hope">hope</a>
            </main>
          </body></html>`
    });
  });
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>BLB fixture</title></head><body>BLB fixture</body></html>'
  }));

  await extensionWorker.evaluate(() => {
    globalThis.__blbSourceCollectorCapture = message => {
      if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
        void chrome.storage.local.set({ __blbTestDailyVersesRefs: message.refs || [] });
      }
    };
    chrome.runtime.onMessage.addListener(globalThis.__blbSourceCollectorCapture);
  });

  await page.goto('https://www.dailyverses.net/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#blb-suite-dailyverses-multiverse')).toHaveCount(0);

  await page.goto('https://www.dailyverses.net/faith', { waitUntil: 'domcontentloaded' });
  const button = page.locator('#blb-suite-dailyverses-multiverse');
  await expect(button).toHaveText('Open Bible References in BLB');
  await button.click();

  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const saved = await chrome.storage.local.get({ __blbTestDailyVersesRefs: [] });
    return saved.__blbTestDailyVersesRefs.length;
  }), { timeout: 10000 }).toBe(3);

  const refs = await extensionWorker.evaluate(async () => {
    const saved = await chrome.storage.local.get({ __blbTestDailyVersesRefs: [] });
    return saved.__blbTestDailyVersesRefs.map(ref => ({
      book: ref.book,
      chapter: ref.chapter,
      from: ref.from,
      to: ref.to,
      url: ref.url
    }));
  });
  expect(refs).toEqual([
    {
      book: 'mark',
      chapter: 11,
      from: 24,
      to: 24,
      url: 'https://www.blueletterbible.org/kjv/mar/11/24/'
    },
    {
      book: 'ephesians',
      chapter: 3,
      from: 16,
      to: 17,
      url: 'https://www.blueletterbible.org/kjv/eph/3/16-17/'
    },
    {
      book: 'hebrews',
      chapter: 11,
      from: 6,
      to: 6,
      url: 'https://www.blueletterbible.org/kjv/heb/11/6/'
    }
  ]);
  await expect(page.locator('#blb-suite-dailyverses-multiverse-status'))
    .toContainText('Opening 3 Bible references in BLB MultiVerse');
});

test('ChurchofJesusChrist shows its BLB references button on scripture-study pages, not the homepage', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'churchofjesuschrist.org': true },
    doubleClickBlbSites: {}
  });

  await context.route('https://www.churchofjesuschrist.org/**', route => {
    const isHome = new URL(route.request().url()).pathname === '/';
    return route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: isHome
        ? '<!doctype html><html><head><title>Church home</title></head><body><a href="/study/scriptures/nt/john/3?lang=eng">John 3</a></body></html>'
        : `<!doctype html><html><head><title>Scripture study fixture</title></head><body>
            <main>
              <h1>Scripture study</h1>
              <a href="/study/scriptures/nt/john/3?id=p16&lang=eng">John 3:16</a>
              <a href="/study/scriptures/nt/rom/8?id=p1-p2&lang=eng">8:1-2</a>
              <a href="/study/scriptures/ot/ps/16?id=p9&lang=eng">Psalm 16:9</a>
              <a href="/study/scriptures/ot/prov/14?id=p32&lang=eng">Proverbs 14:32</a>
              <a href="/study/scriptures/nt/1-pet/1?id=p3-p4&lang=eng">1 Peter 1:3-4</a>
              <a href="/study/scriptures/nt/1-thes/5?id=p8&lang=eng">1 Thessalonians 5:8</a>
              <a href="/study/scriptures/nt/2-tim/1?id=p7-p8&lang=eng">2 Timothy 1:7-8</a>
              <a href="/study/scriptures/nt/rom/8?id=p9-p8&lang=eng">Invalid reversed range</a>
              <a href="/study/manual/lesson?lang=eng">Study lesson</a>
            </main>
          </body></html>`
    });
  });
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>BLB fixture</title></head><body>BLB fixture</body></html>'
  }));

  await extensionWorker.evaluate(() => {
    globalThis.__blbChurchOfJesusChristCapture = message => {
      if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
        void chrome.storage.local.set({ __blbTestChurchOfJesusChristRefs: message.refs || [] });
      }
    };
    chrome.runtime.onMessage.addListener(globalThis.__blbChurchOfJesusChristCapture);
  });

  await page.goto('https://www.churchofjesuschrist.org/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#blb-suite-churchofjesuschrist-multiverse')).toHaveCount(0);

  await page.goto('https://www.churchofjesuschrist.org/study/manual/fixture?lang=eng', { waitUntil: 'domcontentloaded' });
  const button = page.locator('#blb-suite-churchofjesuschrist-multiverse');
  await expect(button).toHaveText('Open Bible References in BLB');
  await button.click();

  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const saved = await chrome.storage.local.get({ __blbTestChurchOfJesusChristRefs: [] });
    return saved.__blbTestChurchOfJesusChristRefs.length;
  }), { timeout: 10000 }).toBe(7);

  const refs = await extensionWorker.evaluate(async () => {
    const saved = await chrome.storage.local.get({ __blbTestChurchOfJesusChristRefs: [] });
    return saved.__blbTestChurchOfJesusChristRefs.map(ref => ({
      book: ref.book,
      chapter: ref.chapter,
      from: ref.from,
      to: ref.to,
      url: ref.url
    }));
  });
  expect(refs).toEqual([
    {
      book: 'john',
      chapter: 3,
      from: 16,
      to: 16,
      url: 'https://www.blueletterbible.org/kjv/jhn/3/16/'
    },
    {
      book: 'romans',
      chapter: 8,
      from: 1,
      to: 2,
      url: 'https://www.blueletterbible.org/kjv/rom/8/1-2/'
    },
    {
      book: 'psalms',
      chapter: 16,
      from: 9,
      to: 9,
      url: 'https://www.blueletterbible.org/kjv/psa/16/9/'
    },
    {
      book: 'proverbs',
      chapter: 14,
      from: 32,
      to: 32,
      url: 'https://www.blueletterbible.org/kjv/pro/14/32/'
    },
    {
      book: '1 peter',
      chapter: 1,
      from: 3,
      to: 4,
      url: 'https://www.blueletterbible.org/kjv/1pe/1/3-4/'
    },
    {
      book: '1 thessalonians',
      chapter: 5,
      from: 8,
      to: 8,
      url: 'https://www.blueletterbible.org/kjv/1th/5/8/'
    },
    {
      book: '2 timothy',
      chapter: 1,
      from: 7,
      to: 8,
      url: 'https://www.blueletterbible.org/kjv/2ti/1/7-8/'
    }
  ]);
  await expect(page.locator('#blb-suite-churchofjesuschrist-multiverse-status'))
    .toContainText('Opening 7 Bible references in BLB MultiVerse');
});

test('Mercy House shows its BLB references button on article pages and collects linked verse URLs', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'mercyhouseministry.com': true },
    doubleClickBlbSites: {}
  });

  await context.route('https://mercyhouseministry.com/**', route => {
    const isHome = new URL(route.request().url()).pathname === '/';
    return route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: isHome
        ? '<!doctype html><html><head><title>Mercy House home</title></head><body><a href="/bible-study/">Bible Study</a></body></html>'
        : `<!doctype html><html><head><title>Mercy House article</title></head><body>
            <main>
              <h1>His Mercies Are New Every Morning</h1>
              <a href="/bible/?b=Lamentations&c=3&v=22-23">Lamentations 3:22-23</a>
              <a href="/bible/?b=Exodus&c=16&v=21">Exodus 16:21</a>
              <a href="/bible/?b=Romans&c=8&v=1–2">Romans 8:1–2</a>
              <a href="/bible/?b=Romans&c=8&v=9-8">Invalid reversed range</a>
              <a href="/about/">About Mercy House</a>
            </main>
          </body></html>`
    });
  });
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>BLB fixture</title></head><body>BLB fixture</body></html>'
  }));

  await extensionWorker.evaluate(() => {
    globalThis.__blbMercyHouseCapture = message => {
      if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
        void chrome.storage.local.set({ __blbTestMercyHouseRefs: message.refs || [] });
      }
    };
    chrome.runtime.onMessage.addListener(globalThis.__blbMercyHouseCapture);
  });

  await page.goto('https://mercyhouseministry.com/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#blb-suite-mercyhouse-multiverse')).toHaveCount(0);

  await page.goto('https://mercyhouseministry.com/bible-study/article/', { waitUntil: 'domcontentloaded' });
  const button = page.locator('#blb-suite-mercyhouse-multiverse');
  await expect(button).toHaveText('Open Bible References in BLB');
  await button.click();

  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const saved = await chrome.storage.local.get({ __blbTestMercyHouseRefs: [] });
    return saved.__blbTestMercyHouseRefs.length;
  }), { timeout: 10000 }).toBe(3);

  const refs = await extensionWorker.evaluate(async () => {
    const saved = await chrome.storage.local.get({ __blbTestMercyHouseRefs: [] });
    return saved.__blbTestMercyHouseRefs.map(ref => ({
      book: ref.book, chapter: ref.chapter, from: ref.from, to: ref.to, url: ref.url
    }));
  });
  expect(refs).toEqual([
    {
      book: 'lamentations', chapter: 3, from: 22, to: 23,
      url: 'https://www.blueletterbible.org/kjv/lam/3/22-23/'
    },
    {
      book: 'exodus', chapter: 16, from: 21, to: 21,
      url: 'https://www.blueletterbible.org/kjv/exo/16/21/'
    },
    {
      book: 'romans', chapter: 8, from: 1, to: 2,
      url: 'https://www.blueletterbible.org/kjv/rom/8/1-2/'
    }
  ]);
  await expect(page.locator('#blb-suite-mercyhouse-multiverse-status'))
    .toContainText('Opening 3 Bible references in BLB MultiVerse');
});

test('OpenBible, Crossway and Sarata show BLB collection buttons on content pages and collect their verse links', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: {
      'openbible.info': true,
      'crossway.org': true,
      'sarata.com': true
    },
    doubleClickBlbSites: {}
  });

  const fixtures = [
    {
      host: 'www.openbible.info',
      home: 'https://www.openbible.info/',
      article: 'https://www.openbible.info/topics/scripture',
      refs: [
        '<a href="https://www.biblegateway.com/passage/?search=2%20Timothy%203%3A16">2 Timothy 3:16</a>',
        '<a href="https://www.biblegateway.com/passage/?search=Romans%2010%3A17">Romans 10:17</a>'
      ],
      button: '#blb-suite-openbible-multiverse',
      expected: [
        ['2 timothy', 3, 16, 'https://www.blueletterbible.org/kjv/2ti/3/16/'],
        ['romans', 10, 17, 'https://www.blueletterbible.org/kjv/rom/10/17/']
      ]
    },
    {
      host: 'www.crossway.org',
      home: 'https://www.crossway.org/',
      article: 'https://www.crossway.org/articles/fixture/',
      refs: [
        '<a href="https://www.esv.org/John+3%3A16/">John 3:16</a>',
        '<a href="https://www.esv.org/Romans+8%3A1-2/">Romans 8:1-2</a>'
      ],
      button: '#blb-suite-crossway-multiverse',
      expected: [
        ['john', 3, 16, 'https://www.blueletterbible.org/kjv/jhn/3/16/'],
        ['romans', 8, 1, 'https://www.blueletterbible.org/kjv/rom/8/1-2/']
      ]
    },
    {
      host: 'sarata.com',
      home: 'https://sarata.com/',
      article: 'https://sarata.com/bible/chapter/Psalms.23.html',
      refs: [
        '<a href="/bible/chapter/Psalms.23.html#23:1">The LORD is my shepherd</a>',
        '<a href="/bible/verses/John.3.html#3:16">For God so loved the world</a>',
        '<a href="/bible/verses/1-Samuel.3.html#3:14-15">1 Samuel 3:14-15</a>',
        '<a href="/bible/verses/John.3.html#3:16-14">Invalid reversed range</a>',
        '<a href="/bible/verses/John.3.html#4:16">Mismatched fragment chapter</a>'
      ],
      button: '#blb-suite-sarata-multiverse',
      expected: [
        ['psalms', 23, 1, 'https://www.blueletterbible.org/kjv/psa/23/1/'],
        ['john', 3, 16, 'https://www.blueletterbible.org/kjv/jhn/3/16/'],
        ['1 samuel', 3, 14, 'https://www.blueletterbible.org/kjv/1sa/3/14-15/']
      ]
    }
  ];

  await context.route('https://www.openbible.info/**', route => {
    const home = new URL(route.request().url()).pathname === '/';
    return route.fulfill({ status: 200, contentType: 'text/html', body:
      home ? '<!doctype html><html><body>OpenBible home</body></html>' :
      '<!doctype html><html><body><main><h1>OpenBible fixture</h1>' +
        fixtures[0].refs.join('') + '</main></body></html>'
    });
  });
  await context.route('https://www.crossway.org/**', route => {
    const home = new URL(route.request().url()).pathname === '/';
    return route.fulfill({ status: 200, contentType: 'text/html', body:
      home ? '<!doctype html><html><body>Crossway home</body></html>' :
      '<!doctype html><html><body><main><h1>Crossway fixture</h1>' +
        fixtures[1].refs.join('') + '</main></body></html>'
    });
  });
  await context.route('https://sarata.com/**', route => {
    const home = new URL(route.request().url()).pathname === '/';
    return route.fulfill({ status: 200, contentType: 'text/html', body:
      home ? '<!doctype html><html><body>Sarata home</body></html>' :
      '<!doctype html><html><body><main><h1>Sarata fixture</h1>' +
        fixtures[2].refs.join('') + '</main></body></html>'
    });
  });
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200, contentType: 'text/html', body: '<!doctype html><title>BLB fixture</title>'
  }));

  await extensionWorker.evaluate(() => {
    globalThis.__blbThreeSiteCapture = message => {
      if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
        void chrome.storage.local.set({ __blbTestThreeSiteRefs: message.refs || [] });
      }
    };
    chrome.runtime.onMessage.addListener(globalThis.__blbThreeSiteCapture);
  });

  for (const fixture of fixtures) {
    await page.goto(fixture.home, { waitUntil: 'domcontentloaded' });
    await expect(page.locator(fixture.button)).toHaveCount(0);
    await page.goto(fixture.article, { waitUntil: 'domcontentloaded' });
    const button = page.locator(fixture.button);
    await expect(button).toHaveText('Open Bible References in BLB');
    await button.click();

    await expect.poll(async () => extensionWorker.evaluate(async () => {
      const saved = await chrome.storage.local.get({ __blbTestThreeSiteRefs: [] });
      return saved.__blbTestThreeSiteRefs.length;
    }), { timeout: 10000 }).toBe(fixture.expected.length);

    const refs = await extensionWorker.evaluate(async () => {
      const saved = await chrome.storage.local.get({ __blbTestThreeSiteRefs: [] });
      return saved.__blbTestThreeSiteRefs.map(ref => [
        ref.book, ref.chapter, ref.from, ref.url
      ]);
    });
    expect(refs).toEqual(fixture.expected);
    await extensionStorage.set({ __blbTestThreeSiteRefs: [] });
  }
});


test('SermonIndex topic pages show the BLB references button and collect linked citations', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'sermonindex.net':true},
    doubleClickBlbSites:{}
  });

  await context.route('https://sermonindex.net/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:`<!doctype html><html><head><title>Christian Life | SermonIndex</title></head><body>
      <main>
        <h1>Christian Life</h1>
        <p><a href="/bible/wordstudy/JOH/3/16/">John 3:16</a></p>
        <p><a href="/bible/wordstudy/ACT/2/38/">Acts 2:38</a></p>
        <p><a href="/bible/wordstudy/EPH/1/13/">Ephesians 1:13-14</a></p>
        <a href="/sermons/fixture/">1 Samuel 15 vs. 10</a>
      </main>
    </body></html>`
  }));
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status:200, contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>BLB fixture</title></head><body>BLB fixture</body></html>'
  }));

  await extensionWorker.evaluate(() => {
    globalThis.__blbSermonIndexCapture = message => {
      if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
        void chrome.storage.local.set({__blbTestSermonIndexRefs:message.refs || []});
      }
    };
    chrome.runtime.onMessage.addListener(globalThis.__blbSermonIndexCapture);
  });

  await page.goto('https://sermonindex.net/topics/christian-life/', {waitUntil:'domcontentloaded'});
  const button = page.locator('#blb-suite-sermonindex-multiverse');
  await expect(button).toHaveText('Open Bible References in BLB');
  await button.click();

  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const saved = await chrome.storage.local.get({__blbTestSermonIndexRefs:[]});
    return saved.__blbTestSermonIndexRefs.length;
  }), {timeout:10000}).toBe(4);

  const refs = await extensionWorker.evaluate(async () => {
    const saved = await chrome.storage.local.get({__blbTestSermonIndexRefs:[]});
    return saved.__blbTestSermonIndexRefs.map(ref => [
      ref.book, ref.chapter, ref.from, ref.to, ref.url
    ]);
  });
  expect(refs).toEqual([
    ['john',3,16,16,'https://www.blueletterbible.org/kjv/jhn/3/16/'],
    ['acts',2,38,38,'https://www.blueletterbible.org/kjv/act/2/38/'],
    ['ephesians',1,13,14,'https://www.blueletterbible.org/kjv/eph/1/13-14/'],
    ['1 samuel',15,10,10,'https://www.blueletterbible.org/kjv/1sa/15/10/']
  ]);
  await expect(page.locator('#blb-suite-sermonindex-multiverse-status'))
    .toContainText('Opening 4 Bible references in BLB MultiVerse');
});


test('source-page collector reports an empty-reference page without sending a MultiVerse request', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'gotquestions.org': true },
    doubleClickBlbSites: {}
  });
  await context.route('https://www.gotquestions.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>Article without Bible links</title></head><body><main><h1>General article</h1><a href="/about/">About</a><a href="https://example.com/">External resource</a></main></body></html>'
  }));
  await extensionWorker.evaluate(() => {
    globalThis.__blbEmptyCollectorRequests = 0;
    globalThis.__blbEmptyCollectorCapture = message => {
      if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
        globalThis.__blbEmptyCollectorRequests++;
      }
    };
    chrome.runtime.onMessage.addListener(globalThis.__blbEmptyCollectorCapture);
  });

  await page.goto('https://www.gotquestions.org/general-article.html', { waitUntil: 'domcontentloaded' });
  const button = page.locator('#blb-suite-gotquestions-multiverse');
  await expect(button).toHaveText('Open Bible References in BLB');
  await button.click();

  await expect(page.locator('#blb-suite-gotquestions-multiverse-status'))
    .toContainText('No linked Bible references found on this page.');
  expect(await extensionWorker.evaluate(() => globalThis.__blbEmptyCollectorRequests)).toBe(0);
});


test('source-page collector recreates its button after the page replaces its body', async ({
  page, context, extensionStorage
}) => {
  await extensionStorage.set({
    masterEnabled: true,
    redirectEnabled: false,
    pageSelectionButtonSites: { 'gotquestions.org': true },
    doubleClickBlbSites: {}
  });
  await context.route('https://www.gotquestions.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>Source body fixture</title></head><body><main>Article</main></body></html>'
  }));
  await page.goto('https://www.gotquestions.org/body-replacement.html', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#blb-suite-gotquestions-multiverse')).toBeVisible({ timeout: 10000 });

  await page.evaluate(() => {
    document.body.remove();
    const replacement = document.createElement('body');
    replacement.innerHTML = '<main>Rebuilt article</main>';
    document.documentElement.appendChild(replacement);
  });
  await expect(page.locator('#blb-suite-gotquestions-multiverse')).toBeVisible({ timeout: 10000 });
});

test("King's Bible collector recreates its button after the page replaces its body", async ({
  page, context, extensionStorage
}) => {
  await extensionStorage.set({
    masterEnabled: true,
    redirectEnabled: false,
    pageSelectionButtonSites: {},
    doubleClickBlbSites: {}
  });
  await context.route('https://www.thekingsbible.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>Kings Bible body fixture</title></head><body><main>Dictionary entry</main></body></html>'
  }));
  await page.goto('https://www.thekingsbible.com/Dictionary/Faith', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#blb-suite-kingsbible-multiverse')).toBeVisible({ timeout: 10000 });

  await page.evaluate(() => {
    document.body.remove();
    const replacement = document.createElement('body');
    replacement.innerHTML = '<main>Rebuilt dictionary entry</main>';
    document.documentElement.appendChild(replacement);
  });
  await expect(page.locator('#blb-suite-kingsbible-multiverse')).toBeVisible({ timeout: 10000 });
});



test('collector startup registrations are cancelled by reinjection cleanup', async () => {
  const modules = [
    'source-page-collector.js',
    'kings-bible-collector.js',
    'webster-collector.js'
  ];

  for (const moduleName of modules) {
    const source = fs.readFileSync(
      path.resolve(__dirname, '../../extension', moduleName),
      'utf8'
    );
    const helperMatch = source.match(
      /    const addStartupListener = \(eventName, listener\) => \{[\s\S]*?    const scheduleStartupRetry = \(callback, delay\) => \{[\s\S]*?\n    \};/
    );
    expect(helperMatch, moduleName + ' startup helpers').not.toBeNull();

    const listeners = new Map();
    const activeTimers = new Set();
    const clearedTimers = [];
    let nextTimerId = 0;
    const document = {
      addEventListener(eventName, listener) {
        const entries = listeners.get(eventName) || new Set();
        entries.add(listener);
        listeners.set(eventName, entries);
      },
      removeEventListener(eventName, listener) {
        listeners.get(eventName)?.delete(listener);
      }
    };
    const sandbox = {
      document,
      setTimeout(callback, delay) {
        const timer = { id: ++nextTimerId, callback, delay };
        activeTimers.add(timer);
        return timer;
      },
      clearTimeout(timer) {
        clearedTimers.push(timer);
        activeTimers.delete(timer);
      }
    };

    vm.runInNewContext(`
      const cleanupCallbacks = [];
      globalThis.cleanup = () => {
        for (const cleanup of cleanupCallbacks.splice(0)) {
          try { cleanup(); } catch (_) {}
        }
      };
      ${helperMatch[0]}
      const onReady = () => {};
      addStartupListener('DOMContentLoaded', onReady);
      scheduleStartupRetry(() => {}, 500);
      scheduleStartupRetry(() => {}, 1500);
    `, sandbox, { filename: moduleName, timeout: 1000 });

    expect(listeners.get('DOMContentLoaded')?.size, moduleName + ' pending DOM-ready listener')
      .toBe(1);
    expect(activeTimers.size, moduleName + ' pending startup retries').toBe(2);

    sandbox.cleanup();

    expect(listeners.get('DOMContentLoaded')?.size, moduleName + ' listener after cleanup')
      .toBe(0);
    expect(activeTimers.size, moduleName + ' timers after cleanup').toBe(0);
    expect(clearedTimers.map(timer => timer.delay).sort((a, b) => a - b))
      .toEqual([500, 1500]);
  }
});


test('source-page MultiVerse status is not recreated by a pending request after cleanup', async () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../extension/source-page-collector.js'), 'utf8');
  const start = source.indexOf('async function openSourcePageBibleReferencesInMultiVerse()');
  const end = source.indexOf('\n        async function ensureSourcePageMultiVerseButton()', start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);

  let resolveResponse;
  const statuses = [];
  const context = {
    collectorActive:true,
    collectSourcePageBibleReferences:() => [{book:'John',chapter:3,from:16,to:16}],
    chrome:{runtime:{sendMessage:() => new Promise(resolve => { resolveResponse = resolve; })}},
    showSourcePageMultiVerseStatus:(...args) => statuses.push(args)
  };
  vm.runInNewContext(
    source.slice(start,end) + '\nthis.__open = openSourcePageBibleReferencesInMultiVerse;',
    context
  );
  const pending = context.__open();
  expect(typeof resolveResponse).toBe('function');

  context.collectorActive = false;
  resolveResponse({ok:true});
  await pending;

  expect(statuses).toEqual([]);
});


test('source collector treats a sensitive SPA route as Master OFF and restores on return', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'dailyverses.net':true},
    doubleClickBlbSites:{'dailyverses.net':true}
  });
  await context.route('https://www.dailyverses.net/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>DailyVerses SPA fixture</title></head><body><main><h1>Daily verse</h1><a href="/john/3/16">John 3:16</a></main></body></html>'
  }));
  await page.goto('https://www.dailyverses.net/faith', {waitUntil:'domcontentloaded'});
  const collector = page.locator('#blb-suite-dailyverses-multiverse');
  await expect(collector).toBeVisible();

  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({url:'https://www.dailyverses.net/faith'}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);
  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},
    world:'ISOLATED',
    func:() => {
      const original = BLBShared.isSensitiveSiteUrl;
      BLBShared.isSensitiveSiteUrl = url => String(url || '').includes('/sensitive-route');
      globalThis.__blbRestoreSensitivePredicate = () => { BLBShared.isSensitiveSiteUrl = original; };
      history.pushState({}, '', '/sensitive-route');
    }
  }), tabId);

  await expect(collector).toHaveCount(0);
  const sensitiveState = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id}, world:'ISOLATED',
      func:() => ({
        doubleClickBound:typeof window.__blbSuiteDoubleClickBoundV2 === 'function'
      })
    });
    return result.result;
  }, tabId);
  expect(sensitiveState.doubleClickBound).toBe(false);
  const savedMaster = await extensionWorker.evaluate(async () => (await chrome.storage.local.get({masterEnabled:false})).masterEnabled);
  expect(savedMaster).toBe(true);

  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},
    world:'ISOLATED',
    func:() => history.pushState({}, '', '/faith')
  }), tabId);
  await expect(collector).toBeVisible();
  await expect.poll(async () => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id}, world:'ISOLATED',
      func:() => typeof window.__blbSuiteDoubleClickBoundV2 === 'function'
    });
    return result.result;
  }, tabId)).toBe(true);

  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},
    world:'ISOLATED',
    func:() => globalThis.__blbRestoreSensitivePredicate?.()
  }), tabId);
});
