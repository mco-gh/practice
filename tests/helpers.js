const { expect } = require('@playwright/test');

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const FOLDER = 'application/vnd.google-apps.folder';

const button = (page, name) => page.getByRole('button', { name, exact: true });

/** Open the app, as if it had been given a Google project (config.js). */
async function openApp(page, { at = '/' } = {}) {
  await page.route('**/config.js', (route) => route.fulfill({ contentType: 'text/javascript', body: "export const google = { clientId: 'practice', apiKey: 'practice' };" }));
  await page.goto(at);
}

/**
 * Stands in for Google: its sign-in window and the player's Drive, kept in memory.
 * `google.trouble` makes things go wrong in one of the ways they can.
 *
 * As with the real one, a page can't download a file's contents without a sign-in. The real one
 * refuses videos too, but only some of the time: 'blocked' does that.
 */
async function fakeGoogle(page) {
  const google = { files: new Map(), trouble: '', signIns: 0 };
  await signInWith(page, google);
  await answerDrive(page, google);
  return google;
}

/** The sign-in window. `google` can belong to another page: the same account on a second device. */
async function signInWith(page, google) {
  await page.route('https://accounts.google.com/gsi/client', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    window.google = { accounts: { oauth2: {
      hasGrantedAllScopes: (response) => !response.refused,
      initTokenClient: ({ callback, error_callback }) => ({ requestAccessToken: async () => {
        const trouble = await window.googleTrouble();
        if (trouble === 'popup') error_callback({ type: 'popup_failed_to_open' });
        else callback({ access_token: 'practice', expires_in: 3600, refused: trouble === 'refused' });
      } }),
    } } };` }));
  await page.exposeFunction('googleTrouble', () => { google.signIns++; return google.trouble; });
}

/** The Drive half alone, for a teacher who only opens a link. */
async function answerDrive(page, google) {
  const { files } = google;
  const isPublic = (file) => Boolean(file && (file.public || isPublic(files.get(file.parents?.[0]))));
  const isTrashed = (file) => Boolean(file && (file.trashed || isTrashed(files.get(file.parents?.[0]))));

  await page.route('https://www.googleapis.com/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (google.trouble === 'offline') return route.abort();
    const refuse = (status, reason) => route.fulfill({ status, headers: CORS, json: { error: { errors: [{ reason }] } } });
    const reply = (json) => route.fulfill({ headers: CORS, json });
    const signedIn = request.headers().authorization === 'Bearer practice';
    const [id, sub] = url.pathname.replace(/^(\/upload)?\/drive\/v3\/files\/?/, '').split('/');
    const file = files.get(id);

    // An upload takes two steps: say what's coming, then send it to the address Google gives.
    // As with the real one, the second step works for anyone who has the address, for a week.
    if (url.searchParams.has('session')) {
      if (google.trouble === 'expired') return refuse(404, 'notFound');
      const target = files.get(url.searchParams.get('session'));
      Object.assign(target, { data: request.postDataBuffer(), trashed: false });
      return reply({ ...target, data: undefined });
    }
    const add = (extra) => {
      const made = { id: `drive-file-${files.size + 1}`, createdTime: new Date(Date.now() + files.size).toISOString(), ...request.postDataJSON(), ...extra };
      files.set(made.id, made);
      return made;
    };
    if (method === 'POST' && !signedIn) return refuse(401, 'authError');
    if (url.pathname.startsWith('/upload')) {
      if (google.trouble === 'full') return refuse(403, 'storageQuotaExceeded');
      if (method === 'PATCH' && !signedIn) return refuse(401, 'authError');
      const made = file ?? add({ trashed: true }); // out of sight until its contents have arrived
      return route.fulfill({ headers: { ...CORS, location: `https://www.googleapis.com/upload/drive/v3/files?session=${made.id}` }, json: {} });
    }
    if (sub?.startsWith('permissions')) {
      if (google.trouble === 'public') return refuse(403, 'publishOutNotPermitted');
      file.public = method === 'POST';
      return reply({});
    }
    const { data, ...details } = file ?? {};
    if (method === 'POST') return reply(add());
    if (method === 'PATCH') {
      if (!signedIn || !file) return refuse(signedIn ? 404 : 401, 'notFound');
      const { appProperties, ...changes } = request.postDataJSON();
      Object.assign(file, changes, { appProperties: { ...file.appProperties, ...appProperties } });
      return reply({ ...details, ...changes });
    }
    // Reading: your own files, or with a key the ones that are shared.
    const readable = (one) => (signedIn || (url.searchParams.get('key') === 'practice' && isPublic(one)));
    if (!id) {
      const q = url.searchParams.get('q'), parent = q.match(/'([^']+)' in parents/)?.[1];
      const kinds = [...q.matchAll(/value='(\w+)'/g)].map((match) => match[1]);
      const found = [...files.values()].filter((one) => readable(one) && !isTrashed(one)
        && (!parent || one.parents?.[0] === parent) && (!kinds.length || kinds.includes(one.appProperties?.practice)) && !(parent && one.mimeType === FOLDER));
      return reply({ files: found.map(({ data, ...one }) => one) });
    }
    if (!file || !readable(file)) return refuse(404, 'notFound');
    if (url.searchParams.get('alt') === 'media') {
      const sorry = !signedIn && (request.resourceType() !== 'media' || google.trouble === 'blocked');
      if (sorry) return route.fulfill({ status: 403, contentType: 'text/html', body: 'Sorry...' }); // and no CORS headers
      const [, from, to] = request.headers().range?.match(/bytes=(\d+)-(\d*)/) ?? [];
      const part = from && file.data.subarray(Number(from), to ? Number(to) + 1 : undefined);
      const range = part && { 'content-range': `bytes ${from}-${Number(from) + part.length - 1}/${file.data.length}` };
      return route.fulfill({ status: part ? 206 : 200, headers: { ...CORS, ...range }, contentType: file.mimeType, body: part ?? file.data });
    }
    return reply({ id, name: file.name, createdTime: file.createdTime, trashed: isTrashed(file) });
  });
}

/** Connect Google Drive and start a session with this name. Ends on the recording page. */
async function startSession(page, name) {
  const connect = button(page, 'Connect Google Drive');
  if (await connect.isVisible()) await connect.click();
  await button(page, 'Start a session').click();
  await page.getByLabel('Name').fill(name);
  await button(page, 'Start session').click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

/** Record a little and stop. The recording is then waiting to be saved or discarded. */
async function play(page, note = '') {
  await button(page, 'Record a snippet').click();
  await expect(page.getByRole('timer')).toHaveText('0:01');
  await button(page, 'Stop').click();
  await expect(button(page, 'Save')).toBeVisible();
  if (note) await page.getByLabel('Note for your teacher').fill(note);
}

/** Record a snippet and save it. */
async function saveSnippet(page, n, note) {
  await play(page, note);
  await button(page, 'Save').click();
  await expect(page.getByRole('heading', { name: `Snippet ${n} is saved` })).toBeVisible();
}

/** End the session. Returns the link for the teacher. */
async function endSession(page) {
  await button(page, 'End session and get the link').click();
  await expect(page.getByRole('heading', { name: 'The link for your teacher' })).toBeVisible();
  return page.getByLabel('Link to this session').inputValue();
}

/** Somebody who only has the link, in a browser of their own with no Google account. */
async function openAsTeacher(browser, google, link, options) {
  const teacher = await (await browser.newContext(options)).newPage();
  teacher.askedToSignIn = false;
  await teacher.route('https://accounts.google.com/**', (route) => { teacher.askedToSignIn = true; return route.abort(); });
  await teacher.route('https://drive.google.com/file/**', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: 'Google Drive’s own player' }));
  await answerDrive(teacher, google);
  await openApp(teacher, { at: link });
  return teacher;
}

/** Wait for a sound or video to really play. */
const isPlaying = (media) => expect.poll(() => media.evaluate((node) => node.currentTime)).toBeGreaterThan(0.2);

/** The names of the sessions on the start page, in order. */
const sessionNames = (page) => page.getByRole('list', { name: 'Your sessions' }).getByRole('heading', { level: 3 });

module.exports = { button, openApp, fakeGoogle, signInWith, answerDrive, startSession, play, saveSnippet, endSession, openAsTeacher, isPlaying, sessionNames };
