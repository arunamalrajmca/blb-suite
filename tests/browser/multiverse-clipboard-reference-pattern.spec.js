const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

test.describe('BLB MultiVerse native-copy reference recognition', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../../extension/multiverse-copy.js'),
    'utf8'
  );
  const declaration = source.match(/const referencePattern\s*=\s*\/([\s\S]*?)\/([a-z]*);/s);

  test('recognizes compact numbered-book abbreviations and preserves existing formats', () => {
    expect(declaration, 'MultiVerse referencePattern must be present in multiverse-copy.js').not.toBeNull();
    const referencePattern = new RegExp(declaration[1], declaration[2]);

    const samples = [
      ['(1Sa 6:5 KJV)', '1Sa', '6', '5'],
      ['(2Sa 7:23 KJV)', '2Sa', '7', '23'],
      ['(1Ki 9:6 KJV)', '1Ki', '9', '6'],
      ['(2Ki 17:7 KJV)', '2Ki', '17', '7'],
      ['(1Ch 5:25 KJV)', '1Ch', '5', '25'],
      ['(2Ch 7:19 KJV)', '2Ch', '7', '19'],
      ['(2Ki 18:33-35 KJV)', '2Ki', '18', '33'],
      ['(John 3:16 KJV)', 'John', '3', '16'],
      ['(1 Samuel 6:5 KJV)', '1 Samuel', '6', '5'],
      ['(2 Chronicles 7:19 KJV)', '2 Chronicles', '7', '19']
    ];

    for (const [input, expectedBook, expectedChapter, expectedVerse] of samples) {
      referencePattern.lastIndex = 0;
      const match = referencePattern.exec(input);
      expect(match, input).not.toBeNull();
      expect(`${match[1] || ''}${match[2]}`.trim(), input).toBe(expectedBook);
      expect(match[3], input).toBe(expectedChapter);
      expect(match[4], input).toBe(expectedVerse);
    }
  });
});


test.describe('BLB MultiVerse clipboard scope', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../../extension/multiverse-copy.js'),
    'utf8'
  );
  

  test('only enhances copies initiated by BLB native Copy buttons', () => {
    expect(source).toContain('let nativeMultiVerseCopyPending = false');
    expect(source).toMatch(/closest\?\.\("#copyButton, #copyByVerseButton"\)/);
    expect(source).toMatch(/if \(!nativeMultiVerseCopyPending\) return;[\s\S]*?e\.preventDefault\(\)/);
    expect(source).toContain('setTimeout(() => { nativeMultiVerseCopyPending = false; }, 0)');
  });
});


test.describe('BLB MultiVerse native clipboard contract', () => {
  async function loadCopyModule(page) {
    await page.route('https://www.blueletterbible.org/tools/MultiVerse.cfm*', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><head><title>MultiVerse copy contract</title></head><body>
        <button id="copyButton" data-clipboard-text="(John 3:16 KJV)">Copy</button>
        <a href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a>
      </body></html>`
    }));
    await page.goto('https://www.blueletterbible.org/tools/MultiVerse.cfm');
    await page.addScriptTag({
      path: path.join(__dirname, '../../extension/multiverse-copy.js')
    });
    await page.evaluate(() => {
      window.BLBMultiVerseCopyModule.initialize({
        BLBShared: { hostnames: { blbWww: 'www.blueletterbible.org' } },
        resolveBibleBook: book => book === 'John' ? { urlKey: 'jhn' } : null,
        isSuiteEnabled: () => true
      });
    });
  }

  test('leaves ordinary copy events to the native page/browser', async ({ page }) => {
    await loadCopyModule(page);
    const result = await page.evaluate(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'ordinary selected text');
      const event = new ClipboardEvent('copy', {
        clipboardData,
        bubbles: true,
        cancelable: true
      });
      document.dispatchEvent(event);
      return {
        defaultPrevented: event.defaultPrevented,
        plain: clipboardData.getData('text/plain'),
        html: clipboardData.getData('text/html')
      };
    });

    expect(result).toEqual({
      defaultPrevented: false,
      plain: 'ordinary selected text',
      html: ''
    });
  });

  test('adds HTML links only when BLB native Copy button initiates the copy', async ({ page }) => {
    await loadCopyModule(page);
    const result = await page.evaluate(() => {
      const button = document.querySelector('#copyButton');
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', button.getAttribute('data-clipboard-text'));
      let copyResult = null;
      button.addEventListener('click', () => {
        const event = new ClipboardEvent('copy', {
          clipboardData,
          bubbles: true,
          cancelable: true
        });
        document.dispatchEvent(event);
        copyResult = {
          defaultPrevented: event.defaultPrevented,
          plain: clipboardData.getData('text/plain'),
          html: clipboardData.getData('text/html')
        };
      }, { once: true });
      button.click();
      return copyResult;
    });

    expect(result.defaultPrevented).toBe(true);
    expect(result.plain).toBe('(John 3:16 KJV)');
    expect(result.html).toContain(
      '<a href="https://www.blueletterbible.org/kjv/jhn/3/16/"'
    );
    expect(result.html).toContain('(John 3:16 KJV)');
  });
});
