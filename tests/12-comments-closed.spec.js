const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, saveSnippet, endSession, openAsTeacher } = require('./helpers');

const WEEK = 7 * 864e5;

test('feedback that can’t be sent is kept, and closed comments can be opened again', async ({ page, browser }) => {
  const google = await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Siciliana');
  await saveSnippet(page, 1);
  const link = await endSession(page);
  await expect(page.getByText(/^Your teacher can comment until/)).toBeVisible();

  const teacher = await openAsTeacher(browser, google, link);
  const comments = teacher.getByRole('list', { name: 'Comments on snippet 1' }).getByRole('listitem');
  const write = button(teacher, 'Write a comment: Snippet 1');
  await write.click();
  await teacher.getByLabel('Comment', { exact: true }).fill('Slower!');
  await button(teacher, 'Add to feedback').click();
  google.trouble = 'offline';
  await button(teacher, 'Send feedback').click();
  await expect(teacher.getByRole('alert').filter({ hasText: 'Couldn’t reach Google.' })).toBeVisible();
  await expect(comments).toHaveText([/Slower!.*Not sent yet/]);
  google.trouble = '';
  await button(teacher, 'Send feedback').click();
  await expect(comments).toHaveText([/Slower!.*Sent/]);

  // A week later there's nothing to press, until the player opens comments again.
  for (const one of [page, teacher]) await one.clock.setFixedTime(Date.now() + WEEK);
  await teacher.reload();
  await expect(comments).toHaveText([/Slower!/]);
  await expect(teacher.getByText(/^This session isn’t taking comments at the moment/)).toBeVisible();
  await expect(write).toBeHidden();
  await page.reload();
  await expect(page.getByText(/^Comments are closed/)).toBeVisible();
  await button(page, 'Keep comments open for a week from now').click();
  await expect(page.getByText(/^Your teacher can comment until/)).toBeVisible();
  await teacher.reload();
  await write.click();
  await teacher.getByLabel('Comment', { exact: true }).fill('Better!');
  await button(teacher, 'Add to feedback').click();
  await button(teacher, 'Send feedback').click();
  await expect(comments).toHaveText([/Slower!.*Sent/, /Better!.*Sent/]);
  await teacher.context().close();
});
