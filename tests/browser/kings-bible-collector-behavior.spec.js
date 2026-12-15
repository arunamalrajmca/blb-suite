const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const contentSource = fs.readFileSync(path.join(root, 'extension/kings-bible-collector.js'), 'utf8');

const books = [
  { name: 'Genesis', bookNumber: 1 },
  { name: 'Exodus', bookNumber: 2 },
  { name: 'Judges', bookNumber: 7 }
];

function normalizeSelectionText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function parseRef(value) {
  const match = normalizeSelectionText(value).match(/^(Genesis|Exodus|Judges)\s+(\d+):(\d+)(?:-(\d+))?$/i);
  if (!match) return null;
  const book = books.find(item => item.name.toLowerCase() === match[1].toLowerCase());
  return { book: book.name, chapter: Number(match[2]), from: Number(match[3]), to: match[4] ? Number(match[4]) : null };
}

function resolveBibleReference(bookName, chapter, from, to) {
  const book = books.find(item => item.name.toLowerCase() === String(bookName || '').toLowerCase());
  if (!book || !Number.isInteger(Number(chapter)) || Number(chapter) < 1 ||
      !Number.isInteger(Number(from)) || Number(from) < 1 ||
      (to != null && (!Number.isInteger(Number(to)) || Number(to) < Number(from)))) return null;
  return { book, chapter: Number(chapter), from: Number(from), to: to == null ? null : Number(to) };
}

function blbUrl(book, chapter, from, to) {
  const item = resolveBibleReference(book, chapter, from, to);
  if (!item) return null;
  const key = item.book.name.toLowerCase();
  return `https://www.blueletterbible.org/kjv/${key}/${item.chapter}/${item.from}/${item.to == null ? '' : item.to + '/'}`;
}

class MockAnchor {
  constructor(attrs, text) {
    this.attrs = attrs;
    this.textContent = text;
  }
  getAttribute(name) {
    const value = this.attrs[name];
    return value == null ? null : String(value);
  }
}

function makeAnchor({ href = '', text = '', dataBible = null, className = '' }) {
  return new MockAnchor({ href, 'data-bible': dataBible, class: className }, text);
}

const collectorHarnessStates = new WeakMap();

function collectCollectorHarness(harness) {
  const state = collectorHarnessStates.get(harness);
  if (!state) throw new Error('Unknown Kings Bible collector harness');
  return state.context.__collector({
    type: state.type,
    anchors: state.anchors,
    querySelectorAll(selector) {
      if (this.type === 'concordance') {
        return this.anchors.filter(anchor => String(anchor.getAttribute('href') || '').startsWith('/Bible/'));
      }
      return this.anchors.filter(anchor => anchor.getAttribute('data-bible') != null || /\bbible\b/i.test(anchor.getAttribute('class') || ''));
    }
  }, state.defaultUrl);
}

function collectorFor(type, anchors) {
  const start = contentSource.indexOf('function collectKingsBibleReferences(');
  const end = contentSource.indexOf('\n  async function collectAllKingsBibleReferences()', start);
  expect(start, 'Kings Bible collector must exist').toBeGreaterThan(-1);
  expect(end, 'Kings Bible collector boundary must exist').toBeGreaterThan(start);
  const collectorSource = contentSource.slice(start, end).trim();
  const context = {
    kingsBibleEntryType: type,
    BOOKS: books,
    URL,
    normalizeSelectionText,
    parseRef,
    resolveBibleReference,
    blbUrl
  };
  vm.runInNewContext(collectorSource + '\nthis.__collector = collectKingsBibleReferences;', context);
  const harness = {};
  collectorHarnessStates.set(harness, {
    context,
    type,
    anchors,
    defaultUrl: 'https://www.thekingsbible.com/' + (type === 'concordance' ? 'Concordance/faith' : 'Dictionary/test')
  });
  return harness;
}

class MockConcordancePage {
  constructor(entryAnchors, paginationAnchors, allAnchors) {
    this.entryAnchors = entryAnchors;
    this.paginationAnchors = paginationAnchors;
    this.allAnchors = allAnchors;
  }
  querySelectorAll(selector) {
    if (selector === 'ul.pagination li.current-page a') return this.paginationAnchors;
    if (selector === 'a[href]') return this.allAnchors;
    if (selector.includes('concordanceitem')) return this.entryAnchors;
    return [];
  }
}

function makeConcordancePage({ entries = [], pageLinks = [], pageNumbers = [] } = {}) {
  const entryAnchors = entries.map(entry => makeAnchor({
    href: entry.href,
    text: entry.text || '',
    className: 'concordanceitem'
  }));
  const paginationAnchors = pageNumbers.map(number => makeAnchor({
    href: '#',
    text: String(number)
  }));
  const otherAnchors = pageLinks.map(link => makeAnchor({
    href: link.href,
    text: link.text
  }));
  const allAnchors = [...entryAnchors, ...paginationAnchors, ...otherAnchors];
  return new MockConcordancePage(entryAnchors, paginationAnchors, allAnchors);
}

function collectAllPagesHarness(harness) {
  const state = collectorHarnessStates.get(harness);
  if (!state?.context?.__collectAll) throw new Error('Unknown all-pages Kings Bible collector harness');
  return state.context.__collectAll();
}

function fetchedPagesForHarness(harness) {
  const state = collectorHarnessStates.get(harness);
  if (!state) throw new Error('Unknown Kings Bible collector harness');
  return state.fetched;
}

function allPagesCollectorFor(pages, startUrl) {
  const start = contentSource.indexOf('function collectKingsBibleReferences(');
  const end = contentSource.indexOf('\n  function showKingsBibleStatus(', start);
  expect(start, 'Kings Bible collector must exist').toBeGreaterThan(-1);
  expect(end, 'Kings Bible all-pages collector boundary must exist').toBeGreaterThan(start);
  const collectorSource = contentSource.slice(start, end);
  const location = new URL(startUrl);
  const fetched = [];
  const context = {
    kingsBibleEntryType: 'concordance',
    cleanupActive: true,
    BOOKS: books,
    URL,
    location,
    document: pages.get(startUrl),
    normalizeSelectionText,
    parseRef,
    resolveBibleReference,
    blbUrl,
    __harnessPages: pages,
    __harnessFetched: fetched
  };
  const helperSource = [
    'class __MockKingsBibleResponse {',
    '  constructor(ok) { this.ok = ok; }',
    "  async text() { return this.ok ? '<mocked page>' : ''; }",
    '}',
    'async function __mockKingsBibleFetch(url) {',
    '  __harnessFetched.push(url);',
    '  return new __MockKingsBibleResponse(__harnessPages.has(url));',
    '}',
    'class __MockKingsBibleDOMParser {',
    '  parseFromString() {',
    '    const url = __harnessFetched[__harnessFetched.length - 1];',
    '    return __harnessPages.get(url);',
    '  }',
    '}',
    'this.fetch = __mockKingsBibleFetch;',
    'this.DOMParser = __MockKingsBibleDOMParser;'
  ].join('\n');
  vm.runInNewContext(collectorSource + '\n' + helperSource + '\nthis.__collectAll = collectAllKingsBibleReferences;', context);
  const harness = {};
  collectorHarnessStates.set(harness, { context, fetched });
  return harness;
}
test.describe("The King's Bible MultiVerse collector behavior", () => {
  test('Concordance uses the structured Bible URL when a caption is malformed and deduplicates equivalent targets', () => {
    const collector = collectorFor('concordance', [
      makeAnchor({ href: '/Bible/2/4?verse=14', text: 'unparseable caption' }),
      makeAnchor({ href: '/Bible/2/4?verse=14', text: 'Exodus 4:14' }),
      makeAnchor({ href: '/Dictionary/Exodus', text: 'Exodus 4:14' }),
      makeAnchor({ href: '/Bible/999/4?verse=14', text: 'unparseable caption' })
    ]);

    const refs = collectCollectorHarness(collector);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({
      book: 'Exodus',
      bookNumber: 2,
      chapter: 4,
      from: 14,
      to: null,
      version: 'kjv',
      text: 'Exodus 4:14'
    });
    expect(refs[0].url).toBe('https://www.blueletterbible.org/kjv/exodus/4/14/');
  });

  test('Dictionary preserves a meaningful caption when the reference is parsed from visible text', () => {
    const collector = collectorFor('dictionary', [
      makeAnchor({ href: '/Dictionary/test', text: 'Genesis 1:1', className: 'bible' })
    ]);

    const refs = collectCollectorHarness(collector);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({
      book: 'Genesis',
      chapter: 1,
      from: 1,
      to: null,
      text: 'Genesis 1:1'
    });
  });

  test('Dictionary resolves an abbreviated data-bible verse range without treating the page as paginated Concordance', () => {
    const collector = collectorFor('dictionary', [
      makeAnchor({ href: '/Bible/7/6?verse=15', text: '6:15-17', dataBible: '65006015', className: 'bible' }),
      makeAnchor({ href: '/Bible/7/6?verse=15', text: '6:15-17', dataBible: '65006015', className: 'bible' }),
      makeAnchor({ href: '/Dictionary/other', text: 'not a reference', className: 'bible' })
    ]);

    const refs = collectCollectorHarness(collector);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({
      book: 'Judges',
      bookNumber: 7,
      chapter: 6,
      from: 15,
      to: 17,
      version: 'kjv',
      text: 'Judges 6:15-17'
    });
    expect(refs[0].url).toBe('https://www.blueletterbible.org/kjv/judges/6/15/17/');
  });

  test('Concordance fetches numbered pages and deduplicates references across pages', async () => {
    const startUrl = 'https://www.thekingsbible.com/Concordance/faith/1';
    const secondUrl = 'https://www.thekingsbible.com/Concordance/faith/2';
    const thirdUrl = 'https://www.thekingsbible.com/Concordance/faith/3';
    const firstPage = makeConcordancePage({
      entries: [
        { href: '/Bible/1/1?verse=1', text: 'Genesis 1:1' }
      ],
      pageNumbers: [1, 2, 3],
      pageLinks: [{ href: '/Concordance/faith/2', text: 'Next' }]
    });
    const secondPage = makeConcordancePage({
      entries: [
        { href: '/Bible/1/1?verse=1', text: 'Genesis 1:1 duplicate' },
        { href: '/Bible/2/4?verse=14', text: 'Exodus 4:14' }
      ],
      pageNumbers: [1, 2, 3],
      pageLinks: [{ href: '/Concordance/faith/3', text: '3' }]
    });
    const thirdPage = makeConcordancePage({
      entries: [{ href: '/Bible/7/6?verse=15', text: 'Judges 6:15' }],
      pageNumbers: [1, 2, 3]
    });
    const pages = new Map([[startUrl, firstPage], [secondUrl, secondPage], [thirdUrl, thirdPage]]);
    const harness = allPagesCollectorFor(pages, startUrl);

    const refs = await collectAllPagesHarness(harness);
    expect(refs.map(ref => ref.text)).toEqual(['Genesis 1:1', 'Exodus 4:14', 'Judges 6:15']);
    expect(new Set(refs.map(ref => ref.url)).size).toBe(3);
    expect(fetchedPagesForHarness(harness)).toContain(secondUrl);
    expect(fetchedPagesForHarness(harness)).toContain(thirdUrl);
    expect(fetchedPagesForHarness(harness).filter(url => url === secondUrl)).toHaveLength(1);
  });


  test('Concordance pagination respects the 20-page safety cap', async () => {
    const startUrl = 'https://www.thekingsbible.com/Concordance/faith/1';
    const pages = new Map();
    const pageNumbers = Array.from({ length: 25 }, (_, index) => index + 1);
    for (let pageNumber = 1; pageNumber <= 20; pageNumber++) {
      const url = `https://www.thekingsbible.com/Concordance/faith/${pageNumber}`;
      pages.set(url, makeConcordancePage({
        pageNumbers: pageNumber === 1 ? pageNumbers : [],
        entries: []
      }));
    }
    const harness = allPagesCollectorFor(pages, startUrl);

    await collectAllPagesHarness(harness);

    expect(fetchedPagesForHarness(harness)).toHaveLength(19);
    expect(fetchedPagesForHarness(harness)).toContain('https://www.thekingsbible.com/Concordance/faith/20');
    expect(fetchedPagesForHarness(harness)).not.toContain('https://www.thekingsbible.com/Concordance/faith/21');
  });

});


test("The King's Bible collector releases its button and click callback on reinjection", async () => {
  class MockElement {
    constructor(tagName, ownerDocument) {
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDocument;
      this.listeners = new Map();
      this.style = {};
      this.parentNode = null;
      this.id = '';
    }
    addEventListener(type, listener) {
      const listeners = this.listeners.get(type) || [];
      listeners.push(listener);
      this.listeners.set(type, listeners);
    }
    removeEventListener(type, listener) {
      this.listeners.set(type, (this.listeners.get(type) || []).filter(item => item !== listener));
    }
    appendChild(child) {
      child.parentNode = this;
      this.ownerDocument.elements.set(child.id, child);
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode = null;
      if (this.id) this.ownerDocument.elements.delete(this.id);
    }
  }

  const document = {
    readyState: 'complete',
    elements: new Map(),
    createElement(tagName) { return new MockElement(tagName, this); },
    getElementById(id) { return this.elements.get(id) || null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {},
    body: null,
    documentElement: { }
  };
  document.body = new MockElement('body', document);
  let dragCleanupCalls = 0;
  let bodyObserverCallback = null;
  let nextFrameId = 0;
  const scheduledFrames = new Map();
  const cancelledFrames = [];
  const storageListeners = new Set();
  const context = {
    document,
    location: {
      hostname: 'www.thekingsbible.com',
      pathname: '/Dictionary/test',
      href: 'https://www.thekingsbible.com/Dictionary/test'
    },
    URL,
    BOOKS: books,
    normalizeSelectionText,
    parseRef,
    resolveBibleReference,
    blbUrl,
    isSuiteEnabled: async () => true,
    isSuiteEnabledNow: () => true,
    makeBlbMultiVerseButtonDraggable(button) {
      button.__blbDragCleanup = () => { dragCleanupCalls += 1; };
    },
    BLBSourcePageCollectorSites: {
      'thekingsbible.com': { collectorModule: 'kings-bible' }
    },
    chrome: {
      storage: {
        onChanged: {
          addListener(listener) { storageListeners.add(listener); },
          removeListener(listener) { storageListeners.delete(listener); }
        }
      }
    },
    setTimeout() { return 1; },
    clearTimeout() {},
    requestAnimationFrame(callback) {
      const id = ++nextFrameId;
      scheduledFrames.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) {
      cancelledFrames.push(id);
      scheduledFrames.delete(id);
    },
    MutationObserver: class {
      constructor(callback) { bodyObserverCallback = callback; }
      observe() {}
      disconnect() {}
    },
    queueMicrotask(callback) { callback(); }
  };
  vm.runInNewContext(contentSource, context);
  const initialize = options => context.BLBKingsBibleCollector.initialize(options);
  const options = {
    BOOKS: books,
    normalizeSelectionText,
    parseRef,
    resolveBibleReference,
    blbUrl,
    isSuiteEnabled: async () => true,
    isSuiteEnabledNow: () => true,
    makeBlbMultiVerseButtonDraggable: context.makeBlbMultiVerseButtonDraggable
  };

  initialize(options);
  await new Promise(resolve => setTimeout(resolve, 0));
  const firstButton = document.getElementById('blb-suite-kingsbible-multiverse');
  expect(firstButton).not.toBeNull();
  const firstClick = firstButton.listeners.get('click') || [];
  expect(firstClick).toHaveLength(1);

  expect(typeof bodyObserverCallback).toBe('function');
  bodyObserverCallback();
  expect(scheduledFrames.size).toBe(1);
  const queuedFrameId = [...scheduledFrames.keys()][0];

  context.__blbKingsBibleCollectorCleanup();
  expect(cancelledFrames).toContain(queuedFrameId);
  expect(scheduledFrames.size).toBe(0);
  expect(document.getElementById('blb-suite-kingsbible-multiverse')).toBeNull();
  expect(firstButton.listeners.get('click')).toHaveLength(0);
  expect(dragCleanupCalls).toBe(1);
  expect(storageListeners.size).toBe(0);

  initialize(options);
  await new Promise(resolve => setTimeout(resolve, 0));
  const replacementButton = document.getElementById('blb-suite-kingsbible-multiverse');
  expect(replacementButton).not.toBeNull();
  expect(replacementButton).not.toBe(firstButton);
  expect(replacementButton.listeners.get('click')).toHaveLength(1);
  context.__blbKingsBibleCollectorCleanup();
});


test("King's Bible pending collection cannot open BLB after collector cleanup", async () => {
  const start = contentSource.indexOf('async function openAllKingsBibleRefs()');
  const end = contentSource.indexOf('\n  async function ensureKingsBibleButton()', start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);

  let resolveRefs;
  const statuses = [];
  const messages = [];
  const context = {
    cleanupActive:true,
    showKingsBibleStatus:message => statuses.push(message),
    collectAllKingsBibleReferences:() => new Promise(resolve => { resolveRefs = resolve; }),
    chrome:{runtime:{sendMessage:message => {
      messages.push(message);
      return Promise.resolve({ok:true});
    }}}
  };
  vm.runInNewContext(
    contentSource.slice(start,end) + '\nthis.__open = openAllKingsBibleRefs;',
    context
  );
  const pending = context.__open();
  expect(typeof resolveRefs).toBe('function');

  context.cleanupActive = false;
  resolveRefs([{url:'https://www.blueletterbible.org/kjv/jhn/3/16/'}]);
  await pending;

  expect(messages).toEqual([]);
  expect(statuses).toEqual(['Collecting references across pages…']);
});

test("King's Bible page collection stops after its owner is cleaned up", () => {
  const start = contentSource.indexOf('async function collectAllKingsBibleReferences()');
  const end = contentSource.indexOf('\n  function showKingsBibleStatus(', start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const collectorSource = contentSource.slice(start,end);
  expect(collectorSource).toContain('while (pending.length && visited.size < 20)');
  expect(collectorSource).toContain('if (!cleanupActive) return [];');
  expect(collectorSource).toContain('if (!cleanupActive) return [];');
});
