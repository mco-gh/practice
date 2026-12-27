const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, saveSnippet, endSession, sessionNames } = require('./helpers');

test('sessions still to be reviewed are listed first', async ({ page }) => {
  await fakeGoogle(page);
  await openApp(page);
  for (const name of ['Older', 'Newer']) {
    await startSession(page, name);
    await saveSnippet(page, 1);
    await endSession(page);
    await page.getByRole('link', { name: 'All sessions' }).click();
  }
  await expect(sessionNames(page)).toHaveText(['Newer', 'Older']);
  await page.getByRole('link', { name: 'Open: Newer' }).click();
  await button(page, 'Mark as reviewed').click();
  await expect(page.getByText('Reviewed', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'All sessions' }).click();
  await expect(sessionNames(page)).toHaveText(['Older', 'Newer']);
  await button(page, 'Update from Google Drive').click(); // Drive remembers it too
  await expect(sessionNames(page)).toHaveText(['Older', 'Newer']);
  await expect(page.getByRole('list', { name: 'Your sessions' }).getByText('Reviewed', { exact: true })).toBeVisible();
});
