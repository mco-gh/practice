const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, saveSnippet, endSession, openAsTeacher, isPlaying } = require('./helpers');

test('a teacher’s text, audio and video comments reach the session all at once, without the teacher signing in', async ({ page, browser }) => {
  const google = await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Chaconne');
  await saveSnippet(page, 1);
  await button(page, 'Record another snippet').click();
  await saveSnippet(page, 2);
  const link = await endSession(page);
  await page.getByRole('link', { name: 'All sessions' }).click();
  const status = (text) => page.getByRole('list', { name: 'Your sessions' }).getByText(text, { exact: true });
  await expect(status('Waiting for review')).toBeVisible();

  // Google won't always play a video straight away for somebody without an account.
  google.trouble = 'blocked';
  const teacher = await openAsTeacher(browser, google, link);
  await expect(teacher.frameLocator('iframe[title="Snippet 1"]').getByText('Google Drive’s own player')).toBeVisible();
  const about = (where, n) => where.getByRole('list', { name: `Comments on snippet ${n}` }).getByRole('listitem');
  const ask = teacher.getByRole('dialog', { name: 'Comment on snippet 2' });
  await button(teacher, 'Write a comment: Snippet 2').click();
  await ask.getByLabel('Comment', { exact: true }).fill('Lovely tone.\nRelax the thumb.');
  await button(ask, 'Add to feedback').click();
  for (const kind of ['audio', 'video']) {
    await button(teacher, `Record ${kind}: Snippet 2`).click();
    await button(ask, 'Record').click();
    await expect(ask.getByRole('timer')).toHaveText('0:01');
    await ask.getByRole('button', { name: /^Stop/ }).click();
    await button(ask, 'Add to feedback').click();
    await expect(ask).toBeHidden();
  }
  await expect(about(teacher, 2)).toHaveText([/Lovely tone\./, /Not sent yet/, /Not sent yet/]);

  // A comment can still be taken back, and closing the page loses nothing.
  await button(teacher, 'Write a comment: Snippet 1').click();
  await teacher.getByLabel('Comment', { exact: true }).fill('On second thoughts');
  await button(teacher, 'Add to feedback').click();
  await expect(teacher.getByText('4 comments, not sent yet')).toBeVisible();
  teacher.once('dialog', (dialog) => dialog.accept());
  await about(teacher, 1).getByRole('button', { name: 'Delete this comment' }).click();
  await expect(about(teacher, 1)).toHaveCount(0);
  await teacher.reload();
  await expect(teacher.getByText('3 comments, not sent yet')).toBeVisible();

  // Until the teacher sends it, the player has nothing.
  await page.reload();
  await expect(status('Waiting for review')).toBeVisible();
  expect([...google.files.values()].filter((file) => file.name.startsWith('Comment ') && file.data)).toHaveLength(0);
  await button(teacher, 'Send feedback').click();
  await expect(teacher.getByText('Your feedback has been sent.')).toBeVisible();
  await expect(about(teacher, 2)).toHaveText([/Sent/, /Sent/, /Sent/]);
  expect(teacher.askedToSignIn).toBe(false);
  await teacher.context().close();

  // The player learns that there's feedback without signing in, and signs in to see it.
  await page.reload();
  await expect(status('Reviewed')).toBeVisible();
  expect(google.signIns).toBe(1);
  await page.getByRole('link', { name: 'Open: Chaconne' }).click();
  await button(page, 'Show the feedback').click();
  await expect(about(page, 2)).toHaveCount(3);
  await expect(about(page, 1)).toHaveCount(0);
  await expect(about(page, 2).first()).toContainText('Lovely tone.');
  await expect(button(page, 'Show the feedback')).toBeHidden();
  for (const kind of ['audio', 'video']) {
    await button(page, `Play the ${kind} comment`).click();
    await isPlaying(page.getByLabel(`${kind === 'audio' ? 'Audio' : 'Video'} comment`, { exact: true }));
  }
});
