// Sessions live in the player's own Google Drive, never on mco.dev.
//
//   Practice/                     one folder for the app
//     <session name>/           one folder for each session
//       1. <session name>.mp4   one video for each snippet; its description is the player's note
//       Comment <slot>          feedback from the teacher: all the comments sent in one go
//       Comment box.json        its description says where to send it; see "Feedback" below
//
// What only the app needs (is it reviewed, archived?) is kept in each folder's appProperties,
// which nobody else can read. Ending a session lets anyone with the link read its folder, so
// the teacher's page can read it straight from Google without a sign-in.
//
// Without a sign-in, Google reliably gives lists and descriptions, but often refuses the contents
// of files: it answers with a "Sorry..." page that scripts can't even read. So whatever the
// teacher's page needs is in a description, videos can fall back on Drive's own player, and
// the player signs in to read feedback.
//
// The drive.file permission only covers files this app made, so it can't see anything else.

import { google as config } from './config.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';

/** `code` ends the name of the message to show: 'error.<code>'. */
export class DriveError extends Error {
  constructor(code, detail = '') {
    super(`${code} ${detail}`.trim());
    this.name = 'DriveError';
    this.code = code;
  }
}

export const isSetUp = () => Boolean(config.clientId && config.apiKey);

// --- Signing in -----------------------------------------------------------------

let loading;
/** Load Google's sign-in script. Call it early: signIn() has to run straight from a click. */
export function prepare() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = resolve;
    script.onerror = () => {
      loading = null; // so the next click tries again
      script.remove();
      reject(new DriveError('network'));
    };
    document.head.append(script);
  });
  return loading;
}

let token = null; // kept only until the page closes
export const isSignedIn = () => Boolean(token && token.expires > Date.now());
export const signOut = () => { token = null; };

/** Ask for permission in Google's pop-up, unless there's still a valid one from earlier. */
export async function signIn() {
  if (isSignedIn()) return;
  if (!isSetUp()) throw new DriveError('setup');
  await prepare();
  await new Promise((resolve, reject) => {
    const { oauth2 } = window.google.accounts;
    oauth2
      .initTokenClient({
        client_id: config.clientId,
        scope: SCOPE,
        callback(response) {
          if (response.error || !oauth2.hasGrantedAllScopes(response, SCOPE)) {
            reject(new DriveError('permission', response.error));
            return;
          }
          token = { value: response.access_token, expires: Date.now() + (response.expires_in - 60) * 1000 };
          resolve();
        },
        error_callback(error) {
          reject(new DriveError(error.type === 'popup_failed_to_open' ? 'popup' : 'permission', error.type));
        },
      })
      .requestAccessToken();
  });
}

// --- Talking to Drive --------------------------------------------------------------

function failure(status, body) {
  let reason = '';
  try { reason = JSON.parse(body).error.errors[0].reason; } catch {}
  if (status === 401) token = null;
  const code = status === 401 ? 'expired' : status === 404 ? 'missing' : reason === 'storageQuotaExceeded' ? 'full' : 'failed';
  return Object.assign(new DriveError(code, `${status} ${reason}`), { status });
}

/** `anonymous` is for public files: sign-ins only reach files that this app made for that account. */
async function request(url, { json, anonymous, ...options } = {}) {
  const headers = { ...(token && !anonymous && { Authorization: `Bearer ${token.value}` }), ...options.headers };
  if (json) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(url, { ...options, headers, ...(json && { body: JSON.stringify(json) }) });
  } catch {
    throw new DriveError('network');
  }
  if (!response.ok) throw failure(response.status, await response.text().catch(() => ''));
  return response;
}

const change = (id, json) => request(`${FILES}/${id}?fields=id`, { method: 'PATCH', json });

async function list(q, fields, extra = {}, options = {}) {
  const files = [];
  let pageToken = '';
  do {
    const query = new URLSearchParams({ q, fields: `nextPageToken,files(${fields})`, pageSize: 1000, orderBy: 'createdTime', ...extra, ...(pageToken && { pageToken }) });
    const page = await (await request(`${FILES}?${query}`, options)).json();
    files.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}

// The app was called Encore, and still finds its files by the tag `encore`. Changing it would
// hide every session recorded so far.
const has = (key, value) => `appProperties has { key='${key}' and value='${value}' }`;
const toSnippet = (file) => ({ id: file.id, note: file.description ?? '', created: file.createdTime });
// Feedback is told apart by name, as a teacher's page can't see appProperties.
const SLOT = /^Comment (\w+-\d+)/;
const toFeedback = (file) => ({ id: file.id, slot: file.name.match(SLOT)[1], created: file.createdTime, comments: null }); // null until it's read

// --- The player's sessions ------------------------------------------------------------

/** Every session in the player's Drive, with its snippets in the order they were recorded. */
export async function listSessions() {
  const files = await list(
    `trashed=false and (${has('encore', 'session')} or ${has('encore', 'snippet')} or ${has('encore', 'comment')} or ${has('encore', 'box')})`,
    'id,name,description,mimeType,createdTime,parents,resourceKey,appProperties',
  );
  const sessions = files.filter((file) => file.appProperties.encore === 'session').map((file) => ({
    id: file.id,
    name: file.name,
    created: file.createdTime,
    key: file.resourceKey,
    shared: file.appProperties.shared === 'true',
    reviewed: file.appProperties.reviewed === 'true', // the player said so
    answered: Number(file.appProperties.answered ?? 0), // how much feedback had come when they asked for more
    commentsUntil: file.appProperties.commentsUntil,
    archived: file.appProperties.archived === 'true',
    snippets: [],
    feedback: [],
  }));
  const byId = new Map(sessions.map((session) => [session.id, session]));
  for (const file of files) {
    const session = byId.get(file.parents?.[0]);
    if (file.appProperties.encore === 'snippet') session?.snippets.push(toSnippet(file));
    if (file.appProperties.encore === 'comment') session?.feedback.push(toFeedback(file));
    if (file.appProperties.encore === 'box' && session) session.box = file.id;
  }
  return sessions;
}

const makeFolder = async (name, kind, parent) => (await request(`${FILES}?fields=id,createdTime,resourceKey`, {
  method: 'POST',
  json: { name, mimeType: FOLDER, appProperties: { encore: kind }, ...(parent && { parents: [parent] }) },
})).json();

async function makeFolderInHome(name, kind) {
  const [home] = await list(`trashed=false and ${has('encore', 'home')}`, 'id');
  return makeFolder(name, kind, (home ?? await makeFolder('Practice', 'home')).id);
}

export async function createSession(name) {
  const folder = await makeFolderInHome(name, 'session');
  return { id: folder.id, name, created: folder.createdTime, key: folder.resourceKey, shared: false, archived: false, snippets: [], feedback: [] };
}

/** Announce an upload. Gives the address to send it to, which works without a sign-in, for a week. */
async function announce(type, details) {
  const start = await request(`${UPLOAD}?uploadType=resumable&fields=id,name,description,createdTime`, {
    method: 'POST',
    headers: { 'X-Upload-Content-Type': type },
    json: { mimeType: type, ...details },
  });
  return start.headers.get('Location');
}

/** Send the file itself. `onProgress` is told how much has gone, from 0 to 1. */
function send(address, blob, type, onProgress) {
  // XMLHttpRequest, as fetch can't say how an upload is getting on.
  return new Promise((resolve, reject) => {
    const sending = new XMLHttpRequest();
    sending.open('PUT', address);
    sending.setRequestHeader('Content-Type', type);
    sending.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(event.loaded / event.total); };
    sending.onerror = () => reject(new DriveError('network'));
    sending.onload = () => {
      if (sending.status >= 300) reject(failure(sending.status, sending.responseText));
      else resolve(JSON.parse(sending.responseText));
    };
    sending.send(blob);
  });
}

/** Save a recording. */
export async function saveSnippet(session, { blob, note }, onProgress) {
  const type = blob.type.split(';')[0];
  const address = await announce(type, {
    name: `${session.snippets.length + 1}. ${session.name}.${type.endsWith('mp4') ? 'mp4' : 'webm'}`,
    description: note, parents: [session.id], appProperties: { encore: 'snippet' },
  });
  return toSnippet(await send(address, blob, type, onProgress));
}

/** End a session: anyone with the link can now read its folder, and send feedback to it. */
export async function shareSession(session) {
  await openFeedback(session);
  try {
    await request(`${FILES}/${session.id}/permissions`, { method: 'POST', json: { type: 'anyone', role: 'reader' } });
  } catch (error) {
    // Work and school accounts can forbid public links.
    throw error.status === 403 ? new DriveError('public', error.message) : error;
  }
  await change(session.id, { appProperties: { shared: 'true' } });
}

/** Set `reviewed`, `answered` or `archived`. */
export const markSession = (session, changes) => change(session.id, { appProperties: Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, String(value)])) });

/** Stop the link working and move the folder to Drive's bin, where it can be restored for 30 days. */
export async function deleteSession(session) {
  const ignoreGone = (error) => { if (error.status !== 404) throw error; };
  if (session.shared) await request(`${FILES}/${session.id}/permissions/anyoneWithLink`, { method: 'DELETE' }).catch(ignoreGone);
  await change(session.id, { trashed: true }).catch(ignoreGone);
}

/** A snippet's video. Needs a sign-in. */
export const readSnippet = async (id) => (await request(`${FILES}/${id}?alt=media`)).blob();

// --- Feedback ---------------------------------------------------------------------------
//
// Google won't let somebody without an account add a file to a folder. But it does take an
// upload that the folder's owner announced earlier, from anyone who knows its address. So
// ending a session announces some empty uploads, the "slots", and lists their addresses in the
// description of a file in the shared folder, the comment box. The teacher's page puts all its
// comments in one free slot, so they reach the player's Drive together or not at all. Google
// keeps an address open for a week, so the player can announce a new set.
//
// A slot's name and type are fixed in advance, so what's in it comes in the file: one line of
// JSON ({ comments: [{ snippet, kind, text, type, size }] }) and then the sounds and videos, in
// the same order.

const SLOTS = 10;
const OPEN_FOR = 7 * 864e5 - 36e5; // Google's week, less an hour to be safe
const FEEDBACK = 'application/x-encore-comment';

/** Take feedback for a week from now. */
export async function openFeedback(session) {
  const batch = crypto.randomUUID().slice(0, 8);
  const until = new Date(Date.now() + OPEN_FOR).toISOString();
  const slots = await Promise.all(Array.from({ length: SLOTS }, async (_, i) => ({
    slot: `${batch}-${i + 1}`,
    address: await announce(FEEDBACK, { name: `Comment ${batch}-${i + 1}`, parents: [session.id], appProperties: { encore: 'comment' } }),
  })));
  const description = JSON.stringify({ until, slots });
  const box = await (await request(`${FILES}${session.box ? `/${session.box}` : ''}?fields=id,description`, {
    method: session.box ? 'PATCH' : 'POST',
    json: { description, ...(!session.box && { name: 'Comment box.json', mimeType: 'application/json', parents: [session.id], appProperties: { encore: 'box' } }) },
  })).json();
  if (box.description !== description) throw new DriveError('failed', 'the comment box was cut short');
  await change(session.id, { appProperties: { commentsUntil: until } });
  Object.assign(session, { box: box.id, commentsUntil: until });
}

/** Send comments on a shared session, all in one go: [{ snippet, kind, text, blob }]. Needs no sign-in. */
export async function sendFeedback(session, comments, onProgress) {
  const { used, until, slots } = await readShared(session); // it may have changed since the page opened
  const taken = new Set([...used, ...session.tried]);
  const free = Date.parse(until) > Date.now() && slots.find(({ slot }) => !taken.has(slot));
  if (!free) throw new DriveError('closed');
  session.tried.push(free.slot); // if it breaks off halfway, the next try gets a fresh one
  const about = comments.map(({ snippet, kind, text, blob }) => ({ snippet, kind, text, type: blob?.type.split(';')[0] ?? '', size: blob?.size ?? 0 }));
  const file = new Blob([JSON.stringify({ comments: about }), '\n', ...comments.flatMap(({ blob }) => blob ?? [])]);
  try {
    await send(free.address, file, FEEDBACK, onProgress);
  } catch (error) {
    // Only the answer may have got lost. Sending it again would give the player everything twice.
    if (await readShared(session).then((now) => now.used.includes(free.slot), () => false)) return;
    throw [404, 410].includes(error.status) ? new DriveError('closed') : error;
  }
}

/** Some of a file's bytes. `to` is the last one, or nothing for all the rest. Needs a sign-in. */
async function readPart(id, from, to = '') {
  const response = await request(`${FILES}/${id}?alt=media`, { headers: { Range: `bytes=${from}-${to}` } });
  const blob = await response.blob();
  return response.status === 206 ? blob : blob.slice(from, to === '' ? undefined : to + 1);
}

/** The comments in some feedback. Anyone could have sent it, so nothing in it is taken on trust. */
export async function readFeedback({ id }) {
  let bytes, end, length = 65536;
  do { // nearly always enough for that first line
    bytes = new Uint8Array(await (await readPart(id, 0, length - 1)).arrayBuffer());
    end = bytes.indexOf(10);
    length *= 16;
  } while (end < 0 && bytes.length === length / 16);
  let about = {};
  try { about = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end))) ?? {}; } catch {}
  // In the first version each comment came by itself, and its sound or video was the rest of the file.
  const all = Array.isArray(about.comments) ? about.comments : [about];
  let start = end + 1;
  return all.filter((one) => one && typeof one === 'object').map(({ snippet, kind, text, type, size }, i) => {
    const comment = { id: `${id}/${i}`, file: id, snippet: String(snippet), kind, text: String(text ?? ''), type: String(type), start };
    if (Number.isSafeInteger(size) && size >= 0) start = (comment.end = start + size);
    return comment;
  }).filter(({ kind, type }) => kind === 'text' || (['audio', 'video'].includes(kind) && type.startsWith(`${kind}/`)));
}

/** A comment's sound or video. */
export async function readCommentMedia({ file, start, end, type }) {
  return new Blob([await readPart(file, start, end && end - 1)], { type });
}

// --- The teacher's page: no sign-in ---------------------------------------------------------

/** What anyone with the link can read. `used` are the slots that have feedback in them. */
export async function readShared({ id, key }) {
  // A few kinds of link need Google's extra "resource key" as well as the id.
  const options = { anonymous: true, headers: key ? { 'X-Goog-Drive-Resource-Keys': `${id}/${key}` } : {} };
  const folder = await (await request(`${FILES}/${id}?${new URLSearchParams({ fields: 'id,name,createdTime,trashed', key: config.apiKey })}`, options)).json();
  if (folder.trashed) throw new DriveError('missing', 'in the bin');
  const files = await list(`'${id}' in parents and trashed=false`, 'id,name,description,mimeType,createdTime', { key: config.apiKey }, options);
  const feedback = files.filter((file) => SLOT.test(file.name)).map(toFeedback);
  let box = {};
  try { box = JSON.parse(files.find((file) => file.name === 'Comment box.json').description); } catch {} // none, or from before descriptions were used
  return {
    id, key, name: folder.name, created: folder.createdTime,
    snippets: files.filter((file) => file.mimeType.startsWith('video/')).map(toSnippet),
    feedback, used: feedback.map(({ slot }) => slot),
    until: box.until ?? 0, slots: box.slots ?? [],
  };
}

/** Where a shared recording plays from, and Drive's own player and page for it, as Google doesn't always allow the first. */
export const videoUrl = (id) => `${FILES}/${id}?alt=media&key=${encodeURIComponent(config.apiKey)}`;
export const embedUrl = (id) => `https://drive.google.com/file/d/${id}/preview`;
export const driveUrl = (id) => `https://drive.google.com/file/d/${id}/view`;

export const linkUrl = ({ id, key }) => `${location.origin}${location.pathname}#/watch/${id}${key ? `/${key}` : ''}`;
