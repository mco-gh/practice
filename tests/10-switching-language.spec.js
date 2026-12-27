const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession } = require('./helpers');

test('the whole app changes language, and remembers it', async ({ page }) => {
  await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Rondo');
  await page.goto('/');
  await button(page, 'Settings').click();
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Français');
  await button(page, 'Terminé').click();
  await expect(page.getByRole('heading', { name: 'Jouez pour votre professeur' })).toBeVisible();
  await expect(page.getByText('Pas encore envoyée')).toBeVisible(); // written by the app, not in the page
  await page.reload();
  await page.getByRole('link', { name: 'Ouvrir: Rondo' }).click();
  await page.getByRole('link', { name: 'Enregistrer un extrait' }).click();
  await expect(page.getByLabel('Note pour votre professeur')).toBeVisible();
  await expect(button(page, 'Enregistrer un extrait')).toBeEnabled();
});
