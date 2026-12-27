const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, signInWith, answerDrive, startSession, saveSnippet, endSession, sessionNames } = require('./helpers');

test('connecting on another device brings the sessions back', async ({ page, browser }) => {
  const google = await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Gavotte');
  await saveSnippet(page, 1, 'Second repeat');
  const link = await endSession(page);

  const phone = await (await browser.newContext()).newPage();
  await signInWith(phone, google);
  await answerDrive(phone, google);
  await openApp(phone);
  await expect(phone.getByRole('heading', { name: 'Your sessions' })).toBeHidden();
  await button(phone, 'Connect Google Drive').click();
  await expect(sessionNames(phone)).toHaveText(['Gavotte']);
  await phone.getByRole('link', { name: 'Open: Gavotte' }).click();
  await expect(phone.getByText('Second repeat')).toBeVisible();
  await expect(phone.getByLabel('Link to this session')).toHaveValue(link);
  await phone.context().close();
});
