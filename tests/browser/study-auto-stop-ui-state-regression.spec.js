const { test, expect } = require('./fixtures');

test('Study UI state carries normalized auto-stop preference into popup startup', async ({
  context, extensionId, extensionWorker
}) => {
  const cases = [
    {stored:45, expected:45},
    {stored:0, expected:0},
    {stored:999, expected:15}
  ];

  for (const item of cases) {
    const state = await extensionWorker.evaluate(async stored => {
      await chrome.storage.local.set({studyAutoStopMinutes:stored});
      const ordinary = await globalThis.getStudyUiState();
      if (Object.prototype.hasOwnProperty.call(ordinary, 'autoStopMinutes')) {
        throw new Error('Ordinary Study UI refresh should not read auto-stop preference');
      }
      return await globalThis.getStudyUiState({includeAutoStopMinutes:true});
    }, item.stored);
    expect(state?.ok).toBe(true);
    expect(state?.autoStopMinutes).toBe(item.expected);
  }

  await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({studyAutoStopMinutes:45});
  });
  const page = await context.newPage();
  try {
    await page.goto('chrome-extension://' + extensionId + '/popup.html', {waitUntil:'domcontentloaded'});
    await expect(page.locator('#studyAutoStop')).toHaveValue('45', {timeout:15000});
    await expect(page.locator('#studyTopic')).toBeEnabled();

    // The existing storage-change listener still refreshes a preference changed
    // in another popup/tab after the initial combined UI-state read.
    await extensionWorker.evaluate(async () => {
      await chrome.storage.local.set({studyAutoStopMinutes:30});
    });
    await expect(page.locator('#studyAutoStop')).toHaveValue('30', {timeout:15000});
  } finally {
    await page.close();
  }
});
