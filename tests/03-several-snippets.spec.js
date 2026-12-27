const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, saveSnippet, endSession, isPlaying } = require('./helpers');

test('a session holds several snippets, in the order they were played', async ({ page }) => {
  await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Concerto');
  await saveSnippet(page, 1, 'The opening');
  await button(page, 'Record another snippet').click();
  await saveSnippet(page, 2, 'The cadenza');

  // Before it's sent, the player can watch it back.
  await page.getByRole('link', { name: 'Back to the session' }).click();
  await button(page, 'Play snippet 2').click();
  await isPlaying(page.getByLabel('Snippet 2', { exact: true }));

  await endSession(page);
  const snippets = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /^Snippet/ }) });
  await expect(snippets).toHaveCount(2);
  await expect(snippets.nth(0)).toContainText('The opening');
  await expect(snippets.nth(1)).toContainText('The cadenza');
});
