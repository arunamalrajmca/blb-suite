// Set this before loading the shared fixture module so only this spec's
// temporary extension copy omits the production static content-script entry.
process.env.BLB_TEST_DISABLE_MANIFEST_CONTENT_SCRIPTS = '1';
const { test, expect } = require('./fixtures');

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
      body: '<!doctype html><html><head><title>BLB registration feasibility</title></head><body><main>John 3:16</main></body></html>'
    }));
    await page.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', { waitUntil: 'domcontentloaded' });
    const readIsolatedWorldProbe = () => extensionWorker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: 'https://www.blueletterbible.org/kjv/jhn/3/16/' });
      if (!Number.isInteger(tab?.id)) return null;
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'ISOLATED',
        func: () => globalThis.__blbSuiteContentBundleEvaluationCountV1 || 0
      });
      return result?.result ?? null;
    });
    await expect.poll(readIsolatedWorldProbe).toBe(1);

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
    await expect.poll(readIsolatedWorldProbe).toBe(0);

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
