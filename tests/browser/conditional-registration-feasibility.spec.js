const { test, expect } = require('./fixtures');

// This spec deliberately removes the static manifest content-script entry from
// the temporary Playwright extension copy. Production files remain untouched.
process.env.BLB_TEST_DISABLE_MANIFEST_CONTENT_SCRIPTS = '1';

test('conditional registration feasibility: BLB document_start and local-file match patterns', async ({
  context, extensionWorker
}) => {
  test.setTimeout(60000);
  const blbProbeId = 'blb-feasibility-document-start-probe';
  const localProbeId = 'blb-feasibility-local-file-probe';
  const page = await context.newPage();
  const progress = (completed, total, phase, status) => {
    console.log('BLB_CONDITIONAL_REGISTRATION_FEASIBILITY ' + JSON.stringify({
      completed, total, remaining: total - completed, phase, status
    }));
  };

  try {
    progress(0, 2, 'BLB dynamic registration', 'starting');
    await extensionWorker.evaluate(async id => {
      const current = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      if (current.length) await chrome.scripting.unregisterContentScripts({ ids: [id] });
      await chrome.scripting.registerContentScripts([{
        id,
        matches: ['https://www.blueletterbible.org/*'],
        js: ['regex-patterns.js'],
        runAt: 'document_start',
        persistAcrossSessions: false
      }]);
    }, blbProbeId);

    await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><script>window.__blbFeasibilityObservedAtDocumentStart = globalThis.__blbSuiteContentBundleEvaluationCountV1 || 0;</script></head><body><main>John 3:16</main></body></html>'
    }));
    await page.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => window.__blbFeasibilityObservedAtDocumentStart))
      .toBe(1);

    const registration = await extensionWorker.evaluate(async id => {
      const [item] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      return item ? {
        id: item.id,
        matches: item.matches,
        js: item.js,
        runAt: item.runAt,
        persistAcrossSessions: item.persistAcrossSessions
      } : null;
    }, blbProbeId);
    expect(registration).toEqual({
      id: blbProbeId,
      matches: ['https://www.blueletterbible.org/*'],
      js: ['regex-patterns.js'],
      runAt: 'document_start',
      persistAcrossSessions: false
    });
    progress(1, 2, 'BLB dynamic registration', 'passed');

    // Unregister and reload: a subsequent document must not receive the probe.
    await extensionWorker.evaluate(async id => {
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    }, blbProbeId);
    await page.reload({ waitUntil: 'domcontentloaded' });
    expect(await page.evaluate(() => window.__blbSuiteContentBundleEvaluationCountV1 || 0)).toBe(0);

    progress(1, 2, 'local-file match-pattern registration', 'starting');
    await extensionWorker.evaluate(async id => {
      const current = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      if (current.length) await chrome.scripting.unregisterContentScripts({ ids: [id] });
      await chrome.scripting.registerContentScripts([{
        id,
        matches: ['file:///*.pdf', 'file:///*.html', 'file:///*.htm'],
        js: ['regex-patterns.js'],
        runAt: 'document_start',
        persistAcrossSessions: false
      }]);
    }, localProbeId);

    const localRegistration = await extensionWorker.evaluate(async id => {
      const [item] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      return item ? {
        id: item.id,
        matches: item.matches,
        js: item.js,
        runAt: item.runAt,
        persistAcrossSessions: item.persistAcrossSessions
      } : null;
    }, localProbeId);
    expect(localRegistration).toEqual({
      id: localProbeId,
      matches: ['file:///*.pdf', 'file:///*.html', 'file:///*.htm'],
      js: ['regex-patterns.js'],
      runAt: 'document_start',
      persistAcrossSessions: false
    });
    progress(2, 2, 'local-file match-pattern registration', 'passed');
  } finally {
    await extensionWorker.evaluate(async ids => {
      const registrations = await chrome.scripting.getRegisteredContentScripts();
      const present = registrations.filter(item => ids.includes(item.id)).map(item => item.id);
      if (present.length) await chrome.scripting.unregisterContentScripts({ ids: present });
    }, [blbProbeId, localProbeId]).catch(() => {});
    await page.close();
  }
});
