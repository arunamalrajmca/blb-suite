const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadBooleanHelpers() {
  const source = fs.readFileSync(path.join(__dirname, '../../extension/omnibox-search-helpers.js'), 'utf8');
  const context = { globalThis: {} };
  vm.runInNewContext(source, context, { filename: 'omnibox-search-helpers.js' });
  return context.globalThis.BLBOmniboxSearchHelpers;
}

test('only explicit uppercase standalone Boolean operators are recognized outside quoted text', () => {
  const { normalizeBooleanOperatorsOutsideQuotes: normalize } = loadBooleanHelpers();
  const cases = [
    ['faith and hope', 'faith and hope'],
    ['faith AND hope', 'faith AND hope'],
    ['grace Or works', 'grace Or works'],
    ['grace NOT works', 'grace NOT works'],
    ['faith not fear OR hope', 'faith not fear OR hope'],
    ['candy, android, orbit', 'candy, android, orbit'],
    ['faith "and or not" hope', 'faith "and or not" hope'],
    ['"faith AND hope"', '"faith AND hope"'],
    ['faith "quoted and text" or hope', 'faith "quoted and text" or hope'],
    ["faith 'and or not' hope", "faith 'and or not' hope"],
  ];
  for (const [input, expected] of cases) {
    expect(normalize(input), input).toBe(expected);
  }
});

test('only explicit uppercase Boolean operators outside quotes bypass local KJV shortcuts', () => {
  const { hasUnquotedBooleanOperator: hasOperator } = loadBooleanHelpers();
  for (const query of [
    'faith AND hope',
    'grace NOT works',
    'faith OR hope',
    'AND faith',
    'faith AND "hope or love"',
    'faith "quoted and phrase" NOT fear',
  ]) {
    expect(hasOperator(query), query).toBe(true);
  }
  for (const query of [
    'faith and hope',
    'faith or hope',
    'faith not fear',
    'faith "and or not"',
    '"faith AND hope"',
    " 'grace not works' ",
    'ORACLE faith',
    'android hope',
    'candy hope',
  ]) {
    expect(hasOperator(query), query).toBe(false);
  }
});

test('b cs queries preserve natural-language connectors and route explicit uppercase Boolean expressions to native BLB', () => {
  const { normalizeBooleanOperatorsOutsideQuotes: normalize, hasUnquotedBooleanOperator: hasOperator } = loadBooleanHelpers();
  const cases = [
    ['faith and hope', 'faith and hope', false],
    ['faith AND hope', 'faith AND hope', true],
    ['grace Or works', 'grace Or works', false],
    ['grace OR works', 'grace OR works', true],
    ['faith not fear', 'faith not fear', false],
    ['faith NOT fear', 'faith NOT fear', true],
    ['"faith and hope"', '"faith and hope"', false],
    ['faith "and or not" hope', 'faith "and or not" hope', false],
    ['faith "quoted and phrase" or hope', 'faith "quoted and phrase" or hope', false],
    ['faith "quoted and phrase" OR hope', 'faith "quoted and phrase" OR hope', true],
    ['candy and android', 'candy and android', false],
    ['ORACLE', 'ORACLE', false],
  ];
  for (const [query, expected, routesToNative] of cases) {
    const normalized = normalize(query);
    expect(normalized, `normalized b cs query: ${query}`).toBe(expected);
    expect(hasOperator(normalized), `Boolean routing decision: ${query}`).toBe(routesToNative);
  }

  const source = fs.readFileSync(path.join(__dirname, '../../extension/background.js'), 'utf8');
  const handler = source.match(/async function handleCaseSensitiveBCommand\(queryText, disposition = 'currentTab'\) \{[\s\S]*?\n\}/)?.[0] || '';
  expect(handler.includes('normalizeBooleanOperatorsOutsideQuotes(rawQuery)')).toBe(true);
  expect(handler.includes('hasUnquotedBooleanOperator(normalizedRawQuery)')).toBe(true);
  expect(handler.indexOf('hasUnquotedBooleanOperator(normalizedRawQuery)') < handler.indexOf('searchCaseSensitiveCorpus(')).toBe(true);
  expect(handler.includes('openCaseSensitiveNativeSearch(normalizedRawQuery, disposition)')).toBe(true);
});

test('omnibox reference boundaries normalize verses but reject invalid chapters and descending ranges', async ({ extensionWorker, extensionStorage }) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });

  const results = await extensionWorker.evaluate(async () => {
    const originalUpdate = chrome.tabs.update;
    const navigations = [];
    chrome.tabs.update = async details => {
      navigations.push(typeof details === 'object' ? details.url : details);
      return {};
    };
    try {
      const cases = [
        ['John 3:0', 'https://www.blueletterbible.org/kjv/jhn/3/1/'],
        ['John 3:999', 'https://www.blueletterbible.org/kjv/jhn/3/36/'],
        ['John 0:1', null],
        ['John 3:16-0', null],
        ['John 3:18-16', null]
      ];
      const output = [];
      for (const [query, expected] of cases) {
        navigations.length = 0;
        await handleBCommand(query);
        output.push({ query, expected, navigations: [...navigations] });
      }
      return output;
    } finally {
      chrome.tabs.update = originalUpdate;
    }
  });

  for (const result of results) {
    if (result.expected) {
      expect(result.navigations, result.query).toContain(result.expected);
    } else {
      expect(result.navigations, result.query).toEqual([]);
    }
  }
});
