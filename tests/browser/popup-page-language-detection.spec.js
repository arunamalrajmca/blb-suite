const { test, expect } = require('./fixtures');

async function openPopup(page, extensionId) {
  await page.goto(\`chrome-extension://\${extensionId}/popup.html\`);
  await expect.poll(() => page.locator('body').evaluate(body =>
    !body.classList.contains('popup-loading')
  )).toBe(true);
}

async function classify(page, snapshot) {
  return page.evaluate(value => globalThis.BLBPopupPageLanguage.classify(value), snapshot);
}

test('declared English remains eligible even when the website offers other languages', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  const result = await classify(page, {
    lang:'en',
    text:'Bonjour, ceci est une page française avec beaucoup de contenu non anglais.'
  });
  expect(result).toMatchObject({isNonEnglish:false, language:'en', confidence:'declared'});
});

test('declared non-English page is classified independently of its website', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  const result = await classify(page, {
    lang:'fr-FR',
    text:'This website also has an English version and an English navigation menu.'
  });
  expect(result).toMatchObject({isNonEnglish:true, language:'fr', confidence:'declared'});
});

test('Tamil and other non-Latin page text is detected without a language declaration', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  const tamil = 'தமிழ் மொழியில் எழுதப்பட்ட இந்த செய்தி மக்களுக்கான முக்கியமான தகவல்களை வழங்குகிறது. இன்று பல்வேறு நிகழ்வுகள் பற்றிய விரிவான செய்திகள் இங்கே உள்ளன.';
  const result = await classify(page, {lang:'', text:tamil});
  expect(result).toMatchObject({isNonEnglish:true, language:'ta', confidence:'script'});
});

test('common Latin-script non-English text is detected from language markers', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  const french = 'Bonjour, ceci est une page avec des informations pour les visiteurs. Nous avons aussi des nouvelles et des articles qui sont publiés chaque jour.';
  const result = await classify(page, {lang:'', text:french});
  expect(result).toMatchObject({isNonEnglish:true, language:'fr', confidence:'lexical'});
});

test('ordinary English text is not mistaken for a non-English page', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  const english = 'This is an English page with information for visitors. The articles are written for people who want to read the latest news and learn more about the subject.';
  const result = await classify(page, {lang:'', text:english});
  expect(result.isNonEnglish).toBe(false);
  expect(result.language).toBe('en');
});

test('short or ambiguous page text fails open rather than hiding the popup', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  const result = await classify(page, {lang:'', text:'Home  Contact  Login'});
  expect(result.isNonEnglish).toBe(false);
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
  expect(result).toEqual({inspection:null, calls:0});
});

test('a detected non-English page gets the explanatory popup notice', async ({ page, extensionId }) => {
  await openPopup(page, extensionId);
  await page.evaluate(() => render({
    isSensitiveSite:false,
    isNonEnglishPage:true,
    pageLanguage:'ta'
  }));
  await expect(page.locator('#sensitiveNoticeTitle')).toHaveText('Features paused on this page');
  await expect(page.locator('#sensitiveNoticeMessage')).toContainText('primarily in a language other than English');
  await expect(page.locator('body')).toHaveClass(/sensitive-restricted/);
});
