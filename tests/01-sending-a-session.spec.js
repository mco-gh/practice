const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, saveSnippet, endSession, openAsTeacher, isPlaying } = require('./helpers');

test('a teacher can watch the snippets and read the notes, without signing in', async ({ page, browser }) => {
  const google = await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Allemande');
  await saveSnippet(page, 1, 'Bars 1 to 8. Too much bow?');

  // Until the session ends, nobody else can open it.
  const session = [...google.files.values()].find((file) => file.name === 'Allemande');
  expect(session.public).toBeFalsy();
  const link = await endSession(page);
  await expect(page.getByText('Waiting for review')).toBeVisible();
  await button(page, 'Copy link').click();
  await expect(page.getByText('Copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  const teacher = await openAsTeacher(browser, google, link);
  await expect(teacher.getByRole('heading', { name: 'Allemande' })).toBeVisible();
  await expect(teacher.getByText('Bars 1 to 8. Too much bow?')).toBeVisible();
  const video = teacher.getByLabel('Snippet 1', { exact: true });
  await video.evaluate((node) => { node.muted = true; return node.play(); });
  await isPlaying(video);
  expect(teacher.askedToSignIn).toBe(false);
  await teacher.context().close();
});
