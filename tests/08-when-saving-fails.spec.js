const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, play } = require('./helpers');

test('each way saving can fail is explained, and the recording is kept', async ({ page }) => {
  const google = await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Sonata');
  await page.reload(); // a new visit, so Google has to be asked again
  await play(page, 'My best take');
  for (const [trouble, words] of [
    ['popup', 'Your browser blocked Google’s sign-in window.'],
    ['refused', 'Google didn’t give Practice permission'],
    ['full', 'Your Google Drive is full.'],
    ['offline', 'Couldn’t reach Google.'],
  ]) {
    google.trouble = trouble;
    await button(page, 'Save').click();
    await expect(page.getByRole('alert')).toContainText(words);
    await expect(page.getByLabel('Your recording')).toBeVisible();
    await expect(page.getByLabel('Note for your teacher')).toHaveValue('My best take');
  }
  google.trouble = '';
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: 'Snippet 1 is saved' })).toBeVisible();
  await expect(page.getByRole('alert')).toBeHidden();
  const saved = [...google.files.values()].filter((file) => file.data);
  expect(saved.map((file) => file.description)).toEqual(['My best take']);
});
