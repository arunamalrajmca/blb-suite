#!/usr/bin/env node
/**
 * Exhaustive characterization of the book-alias map.
 * Compares every alias and every book against the original scan algorithm.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const context = {};
vm.createContext(context);
for (const file of ['extension/books.js', 'extension/book-aliases.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
}
const data = vm.runInContext(`({
  books: BOOKS,
  aliases: EXTRA_BOOK_ALIASES,
  map: BOOK_ALIASES,
  buildBookAliases,
  buildExtraBookAliasIndex
})`, context);

function originalBuildBookAliases(book) {
  const aliases = new Set();
  const canonical = String(book?.name || '').toLowerCase().trim();
  const urlKey = String(book?.urlKey || '').toLowerCase().trim();
  const number = String(book?.bookNumber || '').trim();
  const add = value => {
    const alias = String(value || '').toLowerCase().trim();
    if (!alias || alias === canonical || alias === urlKey || alias === number) return;
    aliases.add(alias);
  };
  for (const [alias, target] of Object.entries(data.aliases)) {
    const normalizedAlias = String(alias || '').toLowerCase().trim();
    if (String(target).toLowerCase() === canonical && normalizedAlias) add(normalizedAlias);
  }
  return [...aliases];
}

assert.equal(data.books.length, 66, 'the alias equivalence check must cover all 66 books');
const index = data.buildExtraBookAliasIndex();
const indexedEntryCount = [...index.values()].reduce((sum, aliases) => sum + aliases.length, 0);
assert.equal(indexedEntryCount, Object.keys(data.aliases).length,
  'the one-time index must retain every explicit alias entry');

const expectedMap = Object.create(null);
for (const book of data.books) {
  const expected = originalBuildBookAliases(book);
  assert.deepEqual(
    JSON.parse(JSON.stringify(data.buildBookAliases(book))),
    expected,
    `the public one-argument helper changed for ${book.name}`
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(data.buildBookAliases(book, index))),
    expected,
    `indexed aliases differ from the original scan for ${book.name}`
  );
  for (const alias of expected) expectedMap[alias] = book.name;
}

assert.deepEqual(
  JSON.parse(JSON.stringify(data.map)),
  JSON.parse(JSON.stringify(expectedMap)),
  'the complete optimized BOOK_ALIASES map differs from the original algorithm'
);
assert.equal(Object.getPrototypeOf(data.map), null, 'BOOK_ALIASES must retain its null prototype');

console.log(`PASS: all ${Object.keys(data.aliases).length} explicit alias entries and all 66 book mappings are equivalent`);
