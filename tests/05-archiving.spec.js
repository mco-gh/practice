const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, sessionNames } = require('./helpers');

test('an archived session is put away, and can be brought back', async ({ page }) => {
  await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Last term');
  await page.goto('/');
  await button(page, 'Archive: Last term').click();
  await expect(sessionNames(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Last term' })).toBeHidden();

  await page.reload();
  await page.getByText('Archived (1)').click();
  await expect(page.getByRole('heading', { name: 'Last term' })).toBeVisible();
  await button(page, 'Take out of archive: Last term').click();
  await expect(sessionNames(page)).toHaveText(['Last term']);
  await expect(page.getByText(/^Archived/)).toBeHidden();
});
