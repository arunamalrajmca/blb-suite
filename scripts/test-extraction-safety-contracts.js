#!/usr/bin/env node
/**
 * Extraction safety: manifest load order, file existence, and module registration.
 * Keep this structural so future extractions can move implementation without
 * freezing unrelated function names or source layout.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const extension = path.join(root, 'extension');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const manifest = JSON.parse(read('extension/manifest.json'));

function position(list, name, description) {
  const index = list.indexOf(name);
  assert.notEqual(index, -1, description + ': missing ' + name);
  return index;
}
function before(list, earlier, later, description) {
  assert.ok(position(list, earlier, description) < position(list, later, description),
    description + ': ' + earlier + ' must load before ' + later);
}

try {
  assert.equal(manifest.minimum_chrome_version, '106',
    'Chrome 106 is required for document-scoped scripting injection');
  console.log('PASS: manifest minimum matches the document-scoped scripting API requirement');

  const scripts = (manifest.content_scripts || []).flatMap(entry => entry.js || []);