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
