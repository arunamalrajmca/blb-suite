const { test, expect } = require('./fixtures');

test('sensitive advertising URLs keep the toolbar popup available for the privacy notice', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const tab = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (!Number.isInteger(tab?.id)) throw new Error('No active tab is available for popup override testing');

    const sensitiveHosts = [
      'ad.doubleclick.net',
      'doubleclick.net',
      'pagead2.googlesyndication.com',
      'www.googleadservices.com',
      'securepubads.g.doubleclick.net',
      'www.amazon-adsystem.com',
      'example.adnxs.com',
      'pixel.criteo.com',
      'www.taboola.com',
      'widgets.outbrain.com'
    ];
    const ordinaryHosts = ['google.com', 'www.google.co.in', 'example.com'];
    const sensitive = sensitiveHosts.map(host => [host, BLBShared.isSensitiveSiteHostname(host)]);
    const ordinary = ordinaryHosts.map(host => [host, BLBShared.isSensitiveSiteHostname(host)]);

    await syncActionPopupForTab({ ...tab, url: 'https://ad.doubleclick.net/ddm/trackclk/' });
    const sensitivePopup = await chrome.action.getPopup({ tabId: tab.id });
    await syncActionPopupForTab({ ...tab, url: 'https://example.com/' });
    const ordinaryPopup = await chrome.action.getPopup({ tabId: tab.id });
    return { sensitive, ordinary, sensitivePopup, ordinaryPopup };
  });

  for (const [host, classified] of result.sensitive) expect(classified, host).toBe(true);
  for (const [host, classified] of result.ordinary) expect(classified, host).toBe(false);
  expect(result.sensitivePopup).toMatch(/(?:^|\\/)popup\\.html$/);
  expect(result.ordinaryPopup).toMatch(/(?:^|\\/)popup\\.html$/);
});
