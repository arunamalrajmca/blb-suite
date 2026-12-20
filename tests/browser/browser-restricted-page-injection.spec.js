const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { expect, test } = require('@playwright/test');

const background = fs.readFileSync(
  path.resolve(__dirname, '../../extension/background.js'),
  'utf8'
);
const manifest = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../../extension/manifest.json'),
  'utf8'
));

test('Chrome Web Store URLs are browser-restricted, not sensitive-site destinations', () => {
  const match = background.match(/function isBrowserRestrictedPageUrl\(url\) \{[\s\S]*?\n\}/);
  expect(match, 'production browser-restricted URL helper exists').not.toBeNull();
  const isBrowserRestrictedPageUrl = vm.runInNewContext(`(${match[0]})`, { URL });

  expect(isBrowserRestrictedPageUrl('https://chromewebstore.google.com/category/extensions')).toBe(true);
  expect(isBrowserRestrictedPageUrl('https://chromewebstore.google.com/')).toBe(true);
  expect(isBrowserRestrictedPageUrl('https://chrome.google.com/webstore/detail/example')).toBe(true);
  expect(isBrowserRestrictedPageUrl('https://chrome.google.com/webstore')).toBe(true);
  expect(isBrowserRestrictedPageUrl('https://chrome.google.com/')).toBe(false);
  expect(isBrowserRestrictedPageUrl('https://example.com/chromewebstore.google.com')).toBe(false);
  expect(isBrowserRestrictedPageUrl('https://www.blueletterbible.org/')).toBe(false);

  // This guard is deliberately separate from BLBShared's sensitive URL policy.
  expect(background).toContain('if (isBrowserRestrictedPageUrl(tab?.url || \'\') || isSensitiveSiteUrl(tab?.url || \'\')) return [];');
  expect(background).toContain('if (!tab?.url || !isHttpPageUrl(tab.url) || isBrowserRestrictedPageUrl(tab.url) || isSensitiveSiteUrl(tab.url)) return false;');
  expect(background).toContain("'https://chromewebstore.google.com/*'");
  expect(background).toContain("'https://chrome.google.com/webstore*'");
});

test('Chrome Web Store exclusion does not remove the extension toolbar popup', () => {
  expect(manifest.action.default_popup).toBe('popup.html');
  expect(background).toContain('function shouldInjectContentScriptForTab');
});
