// Encore: record snippets of practice, keep them in your own Google Drive, and send a
// session to your teacher as one link. drive.js talks to Google, recorder.js to the camera
// and microphone; this file runs the pages:
//
//   #/                        the start page and the list of sessions
//   #/session/<id>            one session
//   #/session/<id>/record     recording for it
//   #/watch/<id>              what the teacher sees, and comments on
import * as drive from './drive.js';
import { Recorder, canRecord, problemOf, runClock, shakeStrings } from './recorder.js';
import { writeComment } from './comment.js';
import { languagePicker, locale, startLanguage, t, tn } from './i18n.js';

startLanguage('encore:lang');

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

// ───────── Sessions ─────────
// Google Drive has the real list. This device keeps a copy, so the page can show it
// straight away; null means Drive was never connected here.
let sessions = null;
try { sessions = JSON.parse(localStorage.getItem('encore:sessions')); } catch {}
function keep() {
  try {
    if (sessions) localStorage.setItem('encore:sessions', JSON.stringify(sessions));
    else localStorage.removeItem('encore:sessions');
  } catch {}
}
const update = (session, changes) => { Object.assign(session, changes); keep(); render(); };

// A comment from the teacher counts as a review, unless the player says otherwise.
const isReviewed = (session) => session.reviewed ?? session.comments.length > 0;
const statusOf = (session) => (isReviewed(session) ? 'reviewed' : session.shared ? 'waiting' : 'open');
const ORDER = ['waiting', 'open', 'reviewed'];
const byReview = (a, b) => ORDER.indexOf(statusOf(a)) - ORDER.indexOf(statusOf(b)) || b.created.localeCompare(a.created);

const day = (date, options = { dateStyle: 'medium' }) => new Intl.DateTimeFormat(locale(), options).format(new Date(date));
const facts = (session) => [day(session.created), tn('count', session.snippets.length), ...(session.comments.length ? [tn('comments.count', session.comments.length)] : [])].join(' · ');

async function sync() {
  const known = new Map(sessions?.flatMap((session) => session.comments).map((comment) => [comment.id, comment]));
  sessions = await drive.listSessions();
  for (const session of sessions) session.comments = session.comments.map((comment) => known.get(comment.id) ?? comment);
  keep();
  render();
}

/** Look for new comments. A sent session can be read by anyone, so this needs no sign-in. */
async function checkComments(session) {
  try {
    const { comments } = await drive.readShared(session);
    const news = comments.filter((comment) => !session.comments.some((old) => old.id === comment.id));
    // Those that a list from Drive only named, too.
    const unread = [...session.comments.filter((comment) => !comment.kind), ...news];
    if (!unread.length) return;
    const read = new Map((await Promise.all(unread.map(drive.readComment))).map((comment) => [comment.id, comment]));
    if (!sessions?.includes(session)) return; // deleted, or replaced by a newer list, meanwhile
    update(session, { comments: [...session.comments, ...news].map((comment) => read.get(comment.id) ?? comment) });
  } catch (error) {
    console.warn('No news from Google Drive:', error.message); // the page works without
  }
}

// ───────── Doing things with Drive ─────────
function showProblem(error) {
  const code = error instanceof drive.DriveError ? error.code : 'failed';
  if (code === 'failed') console.error(error);
  $('problem').querySelector('p').textContent = t(`error.${code}`);
  $('problem').hidden = false;
}
const clearProblem = () => { $('problem').hidden = true; };
$('problem').querySelector('button').addEventListener('click', clearProblem);

/** Sign in if need be, then do the work. Call straight from a click. Says whether it worked. */
let busy = false;
async function withDrive(work) {
  if (busy) return false;
  busy = true;
  document.body.classList.add('busy');
  clearProblem();
  try {
    await drive.signIn();
    await work();
    return true;
  } catch (error) {
    showProblem(error);
    return false;
  } finally {
    busy = false;
    document.body.classList.remove('busy');
  }
}

/** The same for what anyone can read, which needs no sign-in. */
async function publicly(work) {
  clearProblem();
  try { await work(); } catch (error) { showProblem(error); }
}

// ───────── Pages ─────────
let page = { name: 'home' };
const find = (id) => sessions?.find((session) => session.id === id);

function readAddress() {
  const [, name, id, more] = location.hash.split('/');
  if (name === 'watch' && /^[\w-]{10,100}$/.test(id ?? '')) return { name, id, key: more };
  if (name === 'session' && find(id)) {
    if (more === 'record' && !find(id).shared) return { name: 'record', id };
    return { name: 'session', id };
  }
  return { name: 'home' };
}

const unsaved = () => page.name === 'record' && (recorder.recording || Boolean(take));

function open({ first = false } = {}) {
  const next = readAddress();
  if (!(next.name === page.name && next.id === page.id) && unsaved() && !confirm(t('leave'))) {
    history.pushState(null, '', page.hash);
    return;
  }
  if (page.name === 'record') leaveStudio();
  page = { ...next, hash: location.hash };
  clearProblem();
  forgetVideos();
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== page.name;
  // Google's script is only for people with sessions of their own, not for the teacher.
  if (page.name !== 'watch' && drive.isSetUp()) drive.prepare().catch(() => {});
  if (page.name === 'watch') loadShared();
  if (page.name === 'home') sessions?.filter((session) => !session.archived && statusOf(session) === 'waiting').forEach(checkComments);
  if (page.name === 'session' && find(page.id).shared) checkComments(find(page.id));
  if (page.name === 'record') enterStudio();
  render();
  if (!first) {
    scrollTo(0, 0);
    document.querySelector(`#${page.name} h1`).focus({ preventScroll: true });
  }
}
addEventListener('hashchange', () => open());
addEventListener('beforeunload', (event) => { if (unsaved()) event.preventDefault(); });

function render() {
  if (page.name === 'home') renderHome();
  if (page.name === 'session') renderSession();
  if (page.name === 'record') renderStudio();
  if (page.name === 'watch') renderShared();
  $('account').hidden = !sessions;
  const name = { watch: shared?.name }[page.name] ?? find(page.id)?.name;
  document.title = name ? `${name} — Encore` : t('title');
}

// ───────── The start page ─────────
function renderHome() {
  $('start').textContent = sessions ? t('start') : t('connect');
  $('sessions').hidden = !sessions;
  const all = [...(sessions ?? [])].sort(byReview);
  const current = all.filter((session) => !session.archived), old = all.filter((session) => session.archived);
  $('session-list').replaceChildren(...current.map(card));
  $('archived-list').replaceChildren(...old.map(card));
  $('no-sessions').hidden = current.length > 0;
  $('archived').hidden = !old.length;
  $('archived-title').textContent = t('archived', { n: old.length });
}

function badge(node, session) {
  node.className = `status ${statusOf(session)}`;
  node.textContent = t(`status.${statusOf(session)}`);
  return node;
}

function card(session) {
  const button = (text, action, className = 'text-btn') => {
    const node = el('button', { type: 'button', className, textContent: text });
    node.setAttribute('aria-label', `${text}: ${session.name}`);
    node.addEventListener('click', action);
    return node;
  };
  const link = el('a', { className: 'text-btn', href: `#/session/${session.id}`, textContent: t('open') });
  link.setAttribute('aria-label', `${t('open')}: ${session.name}`);
  return el('li', { className: 'card' },
    badge(el('span'), session),
    el('h3', { textContent: session.name }),
    el('p', { className: 'muted', textContent: facts(session) }),
    el('div', { className: 'card-actions' },
      link,
      button(session.archived ? t('unarchive') : t('archive'), () => archive(session)),
      button(t('delete'), () => askDelete(session), 'text-btn danger')));
}

$('start').addEventListener('click', () => {
  if (!sessions) return withDrive(sync);
  $('name').value = t('new.default', { date: day(new Date(), { day: 'numeric', month: 'long' }) });
  $('new-session').showModal();
  $('name').select();
});
$('refresh').addEventListener('click', () => withDrive(sync));

$('new-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = $('name').value.trim();
  if (!name) return;
  $('new-session').close();
  withDrive(async () => {
    const session = await drive.createSession(name);
    sessions.push(session);
    keep();
    location.hash = `#/session/${session.id}/record`;
  });
});

const archive = (session) => withDrive(async () => {
  await drive.markSession(session, 'archived', !session.archived);
  update(session, { archived: !session.archived });
});

let deleting = null;
function askDelete(session) {
  deleting = session;
  $('delete-title').textContent = t('delete.title', { name: session.name });
  $('confirm-delete').returnValue = '';
  $('confirm-delete').showModal();
}
$('confirm-delete').addEventListener('close', () => {
  const session = deleting;
  if ($('confirm-delete').returnValue !== 'delete') return;
  withDrive(async () => {
    await drive.deleteSession(session);
    sessions = sessions.filter((other) => other.id !== session.id);
    keep();
    if (page.name === 'home') render(); else location.hash = '#/';
  });
});

// ───────── One session ─────────
function renderSession() {
  const session = find(page.id);
  $('session-title').textContent = session.name;
  badge($('session-status'), session);
  $('session-facts').textContent = facts(session);
  $('share').hidden = !session.shared;
  $('link').value = session.shared ? drive.linkUrl(session) : '';
  const until = session.commentsUntil ?? 0;
  $('until').textContent = Date.parse(until) > Date.now() ? t('until', { date: day(until, { weekday: 'long', day: 'numeric', month: 'long' }) }) : t('until.over');
  $('snippets').replaceChildren(...session.snippets.map((snippet, i) => snippetItem(snippet, i, session.shared, session.comments)));
  $('no-snippets').hidden = session.snippets.length > 0;
  $('session-open').hidden = session.shared;
  $('add').href = `#/session/${session.id}/record`;
  $('session-end').hidden = !session.snippets.length;
  $('reviewed').hidden = !session.shared;
  $('reviewed').textContent = isReviewed(session) ? t('reviewed.undo') : t('reviewed.mark');
  $('reviewed').className = isReviewed(session) ? 'soft-btn' : 'primary-btn';
  $('archive').textContent = session.archived ? t('unarchive') : t('archive');
}

// Videos fetched for the player, kept while the page is open.
const videos = new Map();
function forgetVideos() {
  for (const url of videos.values()) URL.revokeObjectURL(url);
  videos.clear();
}

/** A sound or video to play in `frame`. If a file from Drive won't, offer Google Drive's own page for it. */
function player(frame, { src, kind = 'video', title, id }) {
  const node = el(kind, { controls: true, playsInline: true, preload: 'metadata', src });
  node.setAttribute('aria-label', title);
  // Phones film upright: give the video its own shape.
  node.addEventListener('loadedmetadata', () => { if (node.videoWidth) frame.style.aspectRatio = node.videoWidth / node.videoHeight; });
  node.addEventListener('error', () => {
    const link = id && el('a', { href: drive.driveUrl(id), target: '_blank', rel: 'noopener', className: 'soft-btn', textContent: t('video.drive') });
    frame.replaceChildren(el('div', { className: 'stage-note' }, el('p', { textContent: t('video.failed') }), link || ''));
  });
  frame.className = kind === 'video' ? 'stage' : 'sound';
  frame.replaceChildren(node);
  return node;
}

/** A play button that first fetches what it plays. `load` gives a Blob. */
function fetchedPlayer({ id, kind = 'video', title, label, load, work }) {
  const frame = el('div', { className: kind === 'video' ? 'stage' : 'sound' });
  if (videos.has(id)) {
    player(frame, { src: videos.get(id), kind, title });
    return frame;
  }
  const play = el('button', { type: 'button', className: 'play-btn' });
  play.setAttribute('aria-label', label);
  play.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
  play.addEventListener('click', () => work(async () => {
    const url = URL.createObjectURL(await load());
    videos.set(id, url);
    const node = player(frame, { src: url, kind, title });
    node.focus();
    node.play().catch(() => {});
  }));
  frame.append(play);
  return frame;
}

/** A snippet with its note and comments. Anyone can stream a shared one; a private one is fetched with the player's sign-in. */
function snippetItem(snippet, i, isShared, comments, ...more) {
  const title = t('snippet', { n: i + 1 }), id = snippet.id;
  let frame;
  if (isShared) player(frame = el('div'), { src: drive.videoUrl(id), title, id });
  else frame = fetchedPlayer({ id, title, label: t('play', { n: i + 1 }), load: () => drive.readSnippet(id), work: withDrive });
  return el('li', { className: 'snippet' }, el('h2', { textContent: title }), frame,
    ...(snippet.note ? [el('p', { className: 'snippet-note', textContent: snippet.note })] : []),
    commentList(snippet, i, comments), ...more);
}

function commentList(snippet, i, comments) {
  const list = el('ul', { className: 'comments' });
  list.setAttribute('aria-label', t('comments', { n: i + 1 }));
  list.append(...comments.filter((comment) => comment.snippet === snippet.id && comment.kind !== 'unknown').map(commentItem));
  return list;
}

function commentItem(comment) {
  const { id, kind, text } = comment;
  const item = el('li', { className: 'comment' }, el('p', { className: 'comment-by', textContent: t('comment.by') }));
  if (kind === 'text') item.append(el('p', { className: 'comment-text', textContent: text }));
  else item.append(fetchedPlayer({ id, kind, title: kind === 'audio' ? t('comment.audio') : t('comment.video'), label: kind === 'audio' ? t('comment.playAudio') : t('comment.playVideo'), load: () => drive.readCommentMedia(comment), work: publicly }));
  return item;
}

for (const button of document.querySelectorAll('.end-btn')) {
  button.addEventListener('click', () => {
    const session = find(page.id);
    withDrive(async () => {
      await drive.shareSession(session);
      update(session, { shared: true });
      if (page.name === 'record') location.hash = `#/session/${session.id}`;
      else $('session-title').focus({ preventScroll: true });
    });
  });
}
$('reviewed').addEventListener('click', () => {
  const session = find(page.id);
  withDrive(async () => {
    const reviewed = !isReviewed(session);
    await drive.markSession(session, 'reviewed', reviewed);
    update(session, { reviewed });
  });
});
$('archive').addEventListener('click', () => archive(find(page.id)));
$('delete').addEventListener('click', () => askDelete(find(page.id)));

$('extend').addEventListener('click', () => {
  const session = find(page.id);
  withDrive(async () => {
    await drive.openComments(session);
    update(session, {});
  });
});

$('link').addEventListener('focus', () => $('link').select());
let copyTimer;
$('copy').addEventListener('click', async () => {
  let message = t('copied');
  try { await navigator.clipboard.writeText($('link').value); } catch { $('link').focus(); message = t('copy.failed'); }
  $('copied').textContent = message;
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { $('copied').textContent = ''; }, 4000);
});
$('send').hidden = !navigator.share;
$('send').addEventListener('click', () => {
  navigator.share({ title: find(page.id).name, text: t('send.text'), url: $('link').value }).catch(() => {}); // closed without sending
});

// ───────── Recording ─────────
const recorder = new Recorder();
let take = null;          // { blob, url }: recorded, but not saved or discarded yet
let step = 'ready';       // ready, recording, take, saving or saved
let cameraProblem = '';   // ends the name of a message, such as 'denied'

async function turnOn(start) {
  cameraProblem = '';
  renderStudio();
  if (!canRecord()) cameraProblem = 'unsupported';
  else {
    try {
      if (!await start()) return;
      $('live').srcObject = recorder.stream;
      $('live').classList.toggle('mirrored', recorder.mirrored);
      $('switch').hidden = !await recorder.hasOtherCamera();
    } catch (error) {
      cameraProblem = problemOf(error);
    }
  }
  if (page.name === 'record') renderStudio();
}

function enterStudio() {
  step = 'ready';
  $('note').value = '';
  turnOn(() => recorder.open());
  shakeStrings($('strings'), recorder, () => page.name === 'record');
}
function leaveStudio() {
  dropTake();
  step = 'ready';
  recorder.close();
  $('live').srcObject = null;
}
function dropTake() {
  $('take').removeAttribute('src');
  $('take').load();
  if (take) URL.revokeObjectURL(take.url);
  take = null;
}

function renderStudio() {
  const session = find(page.id), ready = step === 'ready' || step === 'recording';
  $('record-title').textContent = session.name;
  $('record-back').href = `#/session/${session.id}`;
  $('record-count').textContent = step === 'saved' ? '' : t('snippet', { n: session.snippets.length + 1 });
  $('studio').hidden = step === 'saved';
  $('saved').hidden = step !== 'saved';
  $('saved-title').textContent = t('saved', { n: session.snippets.length });
  $('live').hidden = !ready;
  $('take').hidden = ready;
  $('strings').hidden = !ready;
  $('controls-ready').hidden = !ready;
  $('controls-take').hidden = step !== 'take';
  $('saving').hidden = step !== 'saving';
  $('note').readOnly = step === 'saving';
  $('record').dataset.step = step;
  $('rec').disabled = !recorder.stream || Boolean(cameraProblem);
  $('rec-label').textContent = step === 'recording' ? t('stop') : t('record');
  $('clock').hidden = step !== 'recording';
  $('switch').classList.toggle('off', step !== 'ready' || Boolean(cameraProblem));
  $('camera-off').hidden = !cameraProblem;
  $('camera-problem').textContent = cameraProblem ? t(`camera.${cameraProblem}`) : '';
  $('camera-retry').hidden = cameraProblem === 'unsupported';
  $('record-end').hidden = !(session.snippets.length && (step === 'ready' || step === 'saved'));
}

$('camera-retry').addEventListener('click', () => turnOn(() => recorder.open()));
$('switch').addEventListener('click', () => turnOn(() => recorder.switchCamera()));

$('rec').addEventListener('click', async () => {
  if (step === 'recording') { recorder.stop(); return; }
  clearProblem();
  const id = page.id;
  try {
    const recording = recorder.record();
    step = 'recording';
    runClock($('clock'), () => step === 'recording');
    renderStudio();
    const blob = await recording;
    if (page.name !== 'record' || page.id !== id) return; // they left, and agreed to lose it
    take = { blob, url: URL.createObjectURL(blob) };
    $('take').src = take.url;
    step = 'take';
    renderStudio();
    $('save').focus({ preventScroll: true });
  } catch (error) {
    console.error(error);
    step = 'ready';
    cameraProblem = 'busy';
    if (page.name === 'record') renderStudio();
  }
});

/** Back to the live picture. Phones can turn the camera off in the background, so check. */
function nextSnippet() {
  dropTake();
  step = 'ready';
  $('note').value = '';
  if (recorder.stream?.getTracks().every((track) => track.readyState === 'live')) {
    renderStudio();
    $('live').play().catch(() => {});
  } else turnOn(() => recorder.open());
  $('rec').focus({ preventScroll: true });
}
$('discard').addEventListener('click', () => { clearProblem(); nextSnippet(); });
$('another').addEventListener('click', nextSnippet);

$('save').addEventListener('click', async () => {
  const session = find(page.id);
  $('take').pause();
  const worked = await withDrive(async () => {
    step = 'saving';
    $('progress').removeAttribute('value');
    renderStudio();
    const snippet = await drive.saveSnippet(session, { blob: take.blob, note: $('note').value.trim() }, (done) => { $('progress').value = done; });
    session.snippets.push(snippet);
    keep();
  });
  if (page.name !== 'record') return;
  if (worked) dropTake();
  step = worked ? 'saved' : 'take'; // a take that couldn't be saved is still there to try again
  renderStudio();
  if (worked) $('saved-title').focus({ preventScroll: true });
});

// ───────── The teacher's page ─────────
let shared = null, sharedProblem = '';
async function loadShared() {
  const { hash, id, key } = page;
  shared = null;
  sharedProblem = '';
  try {
    if (!drive.isSetUp()) throw new drive.DriveError('setup');
    const found = await drive.readShared({ id, key });
    const [box, ...comments] = await Promise.all([drive.readBox(found), ...found.comments.map(drive.readComment)]);
    if (page.hash === hash) shared = { ...found, ...box, comments, tried: [] };
  } catch (error) {
    sharedProblem = error.code ?? 'failed';
    if (!error.code) console.error(error);
  }
  if (page.hash === hash) render();
}

function renderShared() {
  $('watch-title').textContent = shared?.name ?? '';
  $('watch-facts').textContent = shared ? facts(shared) : '';
  $('watch-problem').hidden = Boolean(shared);
  $('watch-problem').textContent = !sharedProblem ? t('watch.loading') : sharedProblem === 'missing' ? t('watch.missing') : sharedProblem === 'network' ? t('error.network') : t('watch.failed');
  const isOpen = Date.parse(shared?.until) > Date.now();
  $('watch-hint').hidden = !shared;
  $('watch-hint').textContent = isOpen ? t('watch.hint') : t('error.closed');
  $('watch-snippets').replaceChildren(...(shared?.snippets ?? []).map((snippet, i) => {
    const button = (kind, text) => {
      const node = el('button', { type: 'button', className: 'soft-btn', textContent: text });
      node.setAttribute('aria-label', `${text}: ${t('snippet', { n: i + 1 })}`);
      node.addEventListener('click', () => comment(snippet, i, kind));
      return node;
    };
    return snippetItem(snippet, i, true, shared.comments,
      ...(isOpen ? [el('div', { className: 'controls comment-with' }, button('text', t('comment.write')), button('audio', t('comment.recordAudio')), button('video', t('comment.recordVideo')))] : []));
  }));
}

function comment(snippet, i, kind) {
  const session = shared;
  writeComment(kind, i + 1, async (made, onProgress) => {
    const saved = await drive.leaveComment(session, { ...made, snippet: snippet.id }, onProgress);
    if (made.blob) videos.set(saved.id, URL.createObjectURL(made.blob)); // no need to fetch it back
    session.comments.push(saved);
    if (shared !== session) return;
    // Only this snippet's comments: drawing the page again would stop a video that's playing.
    $('watch-snippets').children[i].querySelector('.comments').replaceWith(commentList(snippet, i, session.comments));
    $('watch-facts').textContent = facts(session);
  });
}

// ───────── Settings and dialogs ─────────
const schemeMeta = document.querySelector('meta[name="color-scheme"]');
for (const input of document.querySelectorAll('#scheme input')) {
  input.checked = input.value === schemeMeta.content;
  input.addEventListener('change', () => {
    schemeMeta.content = input.value;
    try { localStorage.setItem('encore:scheme', input.value); } catch {}
  });
}
languagePicker($('lang'), render);

$('signout').addEventListener('click', () => {
  if (unsaved()) return $('settings').close(); // finish that first
  drive.signOut();
  sessions = null;
  keep();
  $('settings').close();
  if (page.name === 'home' || page.name === 'watch') render(); else location.hash = '#/';
});

for (const button of document.querySelectorAll('[data-close]')) button.addEventListener('click', () => button.closest('dialog').close());

// Older browsers: <dialog closedby> and buttons with command / commandfor.
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (event, dialog) => {
    const r = dialog.getBoundingClientRect();
    return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog')) {
    let pressed = false;
    dialog.addEventListener('pointerdown', (event) => { pressed = event.target === dialog && outside(event, dialog); });
    dialog.addEventListener('pointerup', (event) => { if (pressed && outside(event, dialog)) dialog.close(); });
  }
}
if (!('command' in HTMLButtonElement.prototype)) {
  for (const button of document.querySelectorAll('button[commandfor]')) button.addEventListener('click', () => $(button.getAttribute('commandfor')).showModal());
}

// iPhone and iPad have no install API: say how to do it by hand.
if ((/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) && !navigator.standalone) $('install-tip').hidden = false;
let installPrompt;
addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installPrompt = event; $('install').hidden = false; });
$('install').addEventListener('click', async () => { await installPrompt?.prompt(); installPrompt = null; $('install').hidden = true; });

open({ first: true });
