const { test, expect } = require('@playwright/test');
const { button, openApp, fakeGoogle, startSession, saveSnippet, endSession, openAsTeacher, isPlaying } = require('./helpers');

test('a teacher’s text, audio and video comments reach the session, without signing in', async ({ page, browser }) => {
  const google = await fakeGoogle(page);
  await openApp(page);
  await startSession(page, 'Chaconne');
  await saveSnippet(page, 1);
  await button(page, 'Record another snippet').click();
  await saveSnippet(page, 2);
  const link = await endSession(page);
  await page.getByRole('link', { name: 'All sessions' }).click();
  await expect(page.getByRole('list', { name: 'Your sessions' }).getByText('Waiting for review')).toBeVisible();

  const teacher = await openAsTeacher(browser, google, link);
  const about = (where, n) => where.getByRole('list', { name: `Comments on snippet ${n}` }).getByRole('listitem');
  const ask = teacher.getByRole('dialog', { name: 'Comment on snippet 2' });
  await button(teacher, 'Write a comment: Snippet 2').click();
  await ask.getByLabel('Comment', { exact: true }).fill('Lovely tone.\nRelax the thumb.');
  await button(ask, 'Send comment').click();
  await expect(about(teacher, 2)).toHaveCount(1);
  for (const kind of ['audio', 'video']) {
    await button(teacher, `Record ${kind}: Snippet 2`).click();
    await button(ask, 'Record').click();
    await expect(ask.getByRole('timer')).toHaveText('0:01');
    await ask.getByRole('button', { name: /^Stop/ }).click();
    await button(ask, 'Send comment').click();
    await expect(ask).toBeHidden();
  }
  await expect(about(teacher, 2)).toHaveCount(3);
  expect(teacher.askedToSignIn).toBe(false);
  await teacher.context().close();

  // They're waiting for the player, who is just as free not to sign in again.
  await page.reload();
  await expect(page.getByText('Reviewed', { exact: true }).first()).toBeVisible();
  expect(google.signIns).toBe(1);
  await page.getByRole('link', { name: 'Open: Chaconne' }).click();
  await expect(about(page, 1)).toHaveCount(0);
  await expect(about(page, 2)).toHaveCount(3);
  await expect(about(page, 2).first()).toContainText('Lovely tone.');
  for (const kind of ['audio', 'video']) {
    await button(page, `Play the ${kind} comment`).click();
    await isPlaying(page.getByLabel(`${kind === 'audio' ? 'Audio' : 'Video'} comment`, { exact: true }));
  }
});
