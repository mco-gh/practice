const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, saveSnippet, endSession, openAsTeacher } = require('./helpers');

test('a session put back to waiting stays there until the teacher sends something new', async ({ page, browser }) => {
  const google = await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Gavotte');
  await saveSnippet(page, 1);
  const link = await endSession(page);
  const teacher = await openAsTeacher(browser, google, link);
  const send = async (text) => {
    await button(teacher, 'Write a comment: Snippet 1').click();
    await teacher.getByLabel('Comment', { exact: true }).fill(text);
    await button(teacher, 'Add to feedback').click();
    await button(teacher, 'Send feedback').click();
    await expect(teacher.getByText('Your feedback has been sent.')).toBeVisible();
  };
  const status = (text) => page.getByText(text, { exact: true }).filter({ visible: true });
  /** A new visit, once it has looked for feedback. */
  const comeBack = async () => {
    const looked = page.waitForResponse((response) => response.url().includes('+in+parents'));
    await page.reload();
    await looked;
  };

  await send('Lighter bow');
  await comeBack();
  await expect(status('Reviewed')).toBeVisible();
  await button(page, 'Mark as waiting for review').click();
  await expect(status('Waiting for review')).toBeVisible();
  await comeBack();
  await expect(status('Waiting for review')).toBeVisible();
  await page.getByRole('link', { name: 'All sessions' }).click();
  await button(page, 'Update from Google Drive').click(); // Drive remembers it too
  await expect(status('Waiting for review')).toBeVisible();

  await send('Much better');
  await comeBack();
  await expect(status('Reviewed')).toBeVisible();
  await teacher.context().close();
});
