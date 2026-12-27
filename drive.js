// Sessions live in the player's own Google Drive, never on mco.dev.
//
//   Encore/                     one folder for the app
//     <session name>/           one folder for each session
//       1. <session name>.mp4   one video for each snippet; its description is the player's note
//       Comment <slot>          the teacher's comments: text, audio or video
//       Comment box.json        where to put them; see "Comments" below
//
// What only the app needs (is it reviewed, archived?) is kept in each folder's appProperties,
// which nobody else can read. Ending a session lets anyone with the link read its folder, so
// the teacher's page can fetch everything straight from Google without a sign-in.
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

const has = (key, value) => `appProperties has { key='${key}' and value='${value}' }`;
const toSnippet = (file) => ({ id: file.id, note: file.description ?? '', created: file.createdTime });
// Comments are told apart by name, as a teacher's page can't see appProperties.
const SLOT = /^Comment (\w+-\d+)/;
const toComment = (file) => ({ id: file.id, slot: file.name.match(SLOT)[1], created: file.createdTime });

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
    reviewed: { true: true, false: false }[file.appProperties.reviewed], // undefined until somebody says
    commentsUntil: file.appProperties.commentsUntil,
    archived: file.appProperties.archived === 'true',
    snippets: [],
    comments: [],
  }));
  const byId = new Map(sessions.map((session) => [session.id, session]));
  for (const file of files) {
    const session = byId.get(file.parents?.[0]);
    if (file.appProperties.encore === 'snippet') session?.snippets.push(toSnippet(file));
    if (file.appProperties.encore === 'comment') session?.comments.push(toComment(file));
    if (file.appProperties.encore === 'box' && session) session.box = file.id;
  }
  return sessions;
}

const makeFolder = async (name, kind, parent) => (await request(`${FILES}?fields=id,createdTime,resourceKey`, {
  method: 'POST',
  json: { name, mimeType: FOLDER, appProperties: { encore: kind }, ...(parent && { parents: [parent] }) },
})).json();

async function makeFolderInEncore(name, kind) {
  const [home] = await list(`trashed=false and ${has('encore', 'home')}`, 'id');
  return makeFolder(name, kind, (home ?? await makeFolder('Encore', 'home')).id);
}

export async function createSession(name) {
  const folder = await makeFolderInEncore(name, 'session');
  return { id: folder.id, name, created: folder.createdTime, key: folder.resourceKey, shared: false, archived: false, snippets: [], comments: [] };
}

/** Announce an upload. Gives the address to send it to, which works without a sign-in, for a week. */
async function announce(type, details, id) {
  const start = await request(`${UPLOAD}${id ? `/${id}` : ''}?uploadType=resumable&fields=id,name,description,createdTime`, {
    method: id ? 'PATCH' : 'POST',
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

/** End a session: anyone with the link can now read its folder, and leave comments in it. */
export async function shareSession(session) {
  await openComments(session);
  try {
    await request(`${FILES}/${session.id}/permissions`, { method: 'POST', json: { type: 'anyone', role: 'reader' } });
  } catch (error) {
    // Work and school accounts can forbid public links.
    throw error.status === 403 ? new DriveError('public', error.message) : error;
  }
  await change(session.id, { appProperties: { shared: 'true' } });
}

/** Set `reviewed` or `archived`. */
export const markSession = (session, key, value) => change(session.id, { appProperties: { [key]: String(value) } });

/** Stop the link working and move the folder to Drive's bin, where it can be restored for 30 days. */
export async function deleteSession(session) {
  const ignoreGone = (error) => { if (error.status !== 404) throw error; };
  if (session.shared) await request(`${FILES}/${session.id}/permissions/anyoneWithLink`, { method: 'DELETE' }).catch(ignoreGone);
  await change(session.id, { trashed: true }).catch(ignoreGone);
}

/** A snippet's video, for the player's own eyes. */
export const readSnippet = async (id) => (await request(`${FILES}/${id}?alt=media`)).blob();

// --- Comments ---------------------------------------------------------------------------
//
// Google won't let somebody without an account add a file to a folder. But it does take an
// upload that the folder's owner announced earlier, from anyone who knows its address. So
// ending a session announces some empty uploads, the "slots", and lists their addresses in a
// file in the shared folder, the comment box. The teacher's page puts each comment in a free
// slot, and it lands in the player's Drive. Google keeps an address open for a week, so the
// player can announce a new set.
//
// A slot's name and type are fixed in advance, so what the comment is comes in the file: one
// line of JSON ({ snippet, kind, text, type }) and then the sound or video.

const SLOTS = 20;
const OPEN_FOR = 7 * 864e5 - 36e5; // Google's week, less an hour to be safe
const COMMENT = 'application/x-encore-comment';
const HEAD = 65536; // more than enough for that first line

/** Take comments for a week from now. */
export async function openComments(session) {
  const batch = crypto.randomUUID().slice(0, 8);
  const until = new Date(Date.now() + OPEN_FOR).toISOString();
  const slots = await Promise.all(Array.from({ length: SLOTS }, async (_, i) => ({
    slot: `${batch}-${i + 1}`,
    address: await announce(COMMENT, { name: `Comment ${batch}-${i + 1}`, parents: [session.id], appProperties: { encore: 'comment' } }),
  })));
  const type = 'application/json';
  const details = session.box ? {} : { name: 'Comment box.json', parents: [session.id], appProperties: { encore: 'box' } };
  const box = await send(await announce(type, details, session.box), new Blob([JSON.stringify({ until, slots })]), type);
  await change(session.id, { appProperties: { commentsUntil: until } });
  Object.assign(session, { box: box.id, commentsUntil: until });
}

/** Leave a comment on a shared session: { snippet, kind, text, blob }. Needs no sign-in. */
export async function leaveComment(session, { blob, ...about }, onProgress) {
  const { comments } = await readShared(session); // somebody else may have used some slots
  const used = new Set([...comments.map((comment) => comment.slot), ...session.tried]);
  const free = Date.parse(session.until) > Date.now() && session.slots.find(({ slot }) => !used.has(slot));
  if (!free) throw new DriveError('closed');
  session.tried.push(free.slot); // if it breaks off halfway, the next try gets a fresh one
  const head = { ...about, type: blob?.type.split(';')[0] ?? '' };
  let file;
  try {
    file = await send(free.address, new Blob([JSON.stringify(head), '\n', ...(blob ? [blob] : [])]), COMMENT, onProgress);
  } catch (error) {
    throw [404, 410].includes(error.status) ? new DriveError('closed') : error;
  }
  return { ...toComment(file), ...head };
}

const readPart = async (id, range) => (await request(videoUrl(id), { anonymous: true, headers: { Range: `bytes=${range}` } }));

/** Find out what a comment is. Anyone could have left it, so nothing in it is taken on trust. */
export async function readComment(comment) {
  const bytes = new Uint8Array(await (await readPart(comment.id, `0-${HEAD - 1}`)).arrayBuffer());
  const end = bytes.indexOf(10);
  let about = {};
  try { about = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end))) ?? {}; } catch {}
  const { snippet, kind, text, type } = about;
  const isGood = kind === 'text' || (['audio', 'video'].includes(kind) && String(type).startsWith(`${kind}/`));
  return { ...comment, snippet: String(snippet), kind: isGood ? kind : 'unknown', text: String(text ?? ''), type: String(type), start: end + 1 };
}

/** A comment's sound or video. */
export async function readCommentMedia({ id, start, type }) {
  const response = await readPart(id, `${start}-`);
  const blob = await response.blob();
  return new Blob([response.status === 206 ? blob : blob.slice(start)], { type });
}

// --- The teacher's page: no sign-in ---------------------------------------------------------

export async function readShared({ id, key }) {
  // A few kinds of link need Google's extra "resource key" as well as the id.
  const options = { anonymous: true, headers: key ? { 'X-Goog-Drive-Resource-Keys': `${id}/${key}` } : {} };
  const folder = await (await request(`${FILES}/${id}?${new URLSearchParams({ fields: 'id,name,createdTime,trashed', key: config.apiKey })}`, options)).json();
  if (folder.trashed) throw new DriveError('missing', 'in the bin');
  const files = await list(`'${id}' in parents and trashed=false`, 'id,name,description,mimeType,createdTime', { key: config.apiKey }, options);
  return {
    id, key, name: folder.name, created: folder.createdTime,
    snippets: files.filter((file) => file.mimeType.startsWith('video/')).map(toSnippet),
    comments: files.filter((file) => SLOT.test(file.name)).map(toComment),
    box: files.find((file) => file.name === 'Comment box.json')?.id,
  };
}

/** Where a shared session's comments can go: { until, slots }. */
export async function readBox({ box }) {
  if (!box) return { until: 0, slots: [] };
  return (await request(videoUrl(box), { anonymous: true })).json();
}

/** Where a shared recording plays from, and its page in Google Drive if it won't. */
export const videoUrl = (id) => `${FILES}/${id}?alt=media&key=${encodeURIComponent(config.apiKey)}`;
export const driveUrl = (id) => `https://drive.google.com/file/d/${id}/view`;

export const linkUrl = ({ id, key }) => `${location.origin}${location.pathname}#/watch/${id}${key ? `/${key}` : ''}`;
