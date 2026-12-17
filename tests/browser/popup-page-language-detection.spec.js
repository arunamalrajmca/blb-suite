const { test, expect } = require('./fixtures');

async function openPopup(page, extensionId) {
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect.poll(() => page.locator('body').evaluate(body =>
    !body.classList.contains('popup-loading')
  )).toBe(true);
}

async function classify(page, snapshot) {
  return page.evaluate(value => globalThis.BLBPopupPageLanguage.isNonEnglishPage(value), snapshot);
}

test('English pages remain eligible for the normal popup', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  expect(await classify(page, {lang:'en', text:'English page content'})).toBe(false);
  const multilingualNotice = 'English documentation notice العربية 中文 Français Español';
  expect(await classify(page, {lang:'en', text:multilingualNotice})).toBe(false);
  // Without lang metadata, separate small translated fragments must not be
  // combined into a false non-English classification.
  expect(await classify(page, {lang:'', text:multilingualNotice})).toBe(false);
});

test('declared non-English pages are treated as sensitive', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  expect(await classify(page, {lang:'fr-FR', text:'This site also has an English version'})).toBe(true);
});

test('Tamil page text is detected when the page has no language declaration', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  const tamil = 'தமிழ் மொழியில் எழுதப்பட்ட இந்த செய்தி மக்களுக்கான முக்கியமான தகவல்களை வழங்குகிறது. இன்று பல்வேறு நிகழ்வுகள் பற்றிய விரிவான செய்திகள் இங்கே உள்ளன.';
  expect(await classify(page, {lang:'', text:tamil})).toBe(true);
});

test('short or ambiguous text does not hide the normal popup', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  expect(await classify(page, {lang:'', text:'Home Contact Login'})).toBe(false);
});

test('language inspection never runs without existing host access', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  const result = await page.evaluate(async () => {
    let calls = 0;
    const original = chrome.scripting.executeScript.bind(chrome.scripting);
    Object.defineProperty(chrome.scripting, 'executeScript', {
      configurable:true,
      value:async (...args) => { calls++; return original(...args); }
    });
    const inspection = await inspectActivePageLanguage(
      {id:123456,url:'https://example.com/'}, false
    );
    return {inspection, calls};
  });
  expect(result).toEqual({inspection:false, calls:0});
});

test('a detected non-English page shows the existing sensitive-site warning', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  const restrictedClassApplied = await page.evaluate(() => {
    render({isSensitiveSite:false, isNonEnglishPage:true});
    return document.body.classList.contains('sensitive-restricted');
  });
  expect(restrictedClassApplied).toBe(true);
  await expect(page.locator('#sensitiveNoticeTitle')).toHaveText('Features unavailable on this page');
  await expect(page.locator('#sensitiveNoticeMessage')).toHaveText('KJV Scripture Tools is not available on this page.');
});

test('Christian-related URL keywords bypass page-language inspection', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  const matches = await page.evaluate(() => [
    'https://bible.example.com/',
    'https://example.com/grace',
    'https://example.com/faith-and-life',
    'https://example.com/churches',
    'https://christian.example.com/'
  ].map(url => BLBPopupPageLanguage.isChristianRelatedUrl(url)));
  expect(matches).toEqual([true, true, true, true, true]);
  const queryOnly = await page.evaluate(() =>
    BLBPopupPageLanguage.isChristianRelatedUrl('https://example.com/search?q=bible')
  );
  expect(queryOnly).toBe(false);
});

test('page-language result is reused for the same tab and URL', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  const result = await page.evaluate(async () => {
    const tab = {id:987654,url:'https://cache-check.example/article'};
    const key = `blbPopupPageLanguage:${tab.id}:${tab.url}`;
    await chrome.storage.session.remove(key);
    let calls = 0;
    const original = chrome.scripting.executeScript;
    Object.defineProperty(chrome.scripting, 'executeScript', {
      configurable:true,
      value:async () => {
        calls++;
        return [{result:{lang:'',text:'தமிழ் மொழியில் எழுதப்பட்ட செய்தி மக்களுக்கான முக்கியமான தகவல்களை வழங்குகிறது. இன்று பல்வேறு நிகழ்வுகள் பற்றிய விரிவான செய்திகள் இங்கே உள்ளன.'}}];
      }
    });
    try {
      const first = await inspectActivePageLanguage(tab, true);
      const second = await inspectActivePageLanguage(tab, true);
      return {first, second, calls};
    } finally {
      Object.defineProperty(chrome.scripting, 'executeScript', {
        configurable:true,
        writable:true,
        value:original
      });
      await chrome.storage.session.remove(key);
    }
  });
  expect(result).toEqual({first:true, second:true, calls:1});
});
