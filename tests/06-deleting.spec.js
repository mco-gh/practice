const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, saveSnippet, endSession, openAsTeacher, sessionNames } = require('./helpers');

test('deleting asks first, then the link stops working', async ({ page, browser }) => {
  const google = await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Étude');
  await saveSnippet(page, 1);
  const link = await endSession(page);
  await page.getByRole('link', { name: 'All sessions' }).click();

  const ask = page.getByRole('dialog', { name: 'Delete “Étude”?' });
  await button(page, 'Delete: Étude').click();
  await button(ask, 'Cancel').click();
  await expect(sessionNames(page)).toHaveText(['Étude']);
  await button(page, 'Delete: Étude').click();
  await button(ask, 'Delete session').click();
  await expect(sessionNames(page)).toHaveCount(0);

  // In Drive's bin, where it can be restored, and no longer public.
  const session = [...google.files.values()].find((file) => file.name === 'Étude');
  expect(session).toMatchObject({ trashed: true, public: false });
  const teacher = await openAsTeacher(browser, google, link);
  await expect(teacher.getByText(/^This session isn’t being shared any more/)).toBeVisible();
  await teacher.context().close();
});
