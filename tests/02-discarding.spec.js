const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, play, saveSnippet } = require('./helpers');

test('discarding goes straight back to recording, and saves nothing', async ({ page }) => {
  const google = await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Scales');
  await play(page, 'A bad start');
  await expect(page.getByLabel('Your recording')).toBeVisible(); // to listen before deciding
  await button(page, 'Discard').click();
  await expect(button(page, 'Record a snippet')).toBeEnabled();
  await expect(page.getByLabel('Your camera').filter({ visible: true })).toBeVisible();
  await expect(page.getByLabel('Note for your teacher')).toHaveValue('');
  const videos = () => [...google.files.values()].filter((file) => file.mimeType.startsWith('video/'));
  expect(videos()).toHaveLength(0);
  await saveSnippet(page, 1, 'Better');
  expect(videos().map((file) => file.description)).toEqual(['Better']);
});
