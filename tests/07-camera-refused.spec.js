const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, saveSnippet } = require('./helpers');

test('refusing the camera is explained, and trying again works', async ({ page }) => {
  await page.addInitScript(() => {
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let asked = 0;
    navigator.mediaDevices.getUserMedia = async (wants) => {
      if (!asked++) throw new DOMException('Permission denied', 'NotAllowedError');
      return ask(wants);
    };
  });
  await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Minuet');
  await expect(page.getByRole('alert')).toHaveText(/^Practice needs your camera and microphone\./);
  await expect(button(page, 'Record a snippet')).toBeDisabled();
  await button(page, 'Turn on the camera').click();
  await expect(page.getByRole('alert')).toBeHidden();
  await saveSnippet(page, 1);
});
