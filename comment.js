// The window where the teacher writes or records one comment.
import { Recorder, canRecord, problemOf, runClock, shakeStrings } from './recorder.js';
import { t } from './i18n.js';

const $ = (id) => document.getElementById(`comment${id && `-${id}`}`);
const dialog = $('');
const recorder = new Recorder();

let kind = 'text';        // text, audio or video
let step = 'ready';       // ready, recording, take or sending
let take = null;          // { blob, url }
let problem = '';
let send = null;

/** Ask for a comment on snippet `n`, and hand it to `sender`: { kind, text, blob }. If that throws, it can be tried again. */
export function writeComment(asked, n, sender) {
  send = sender;
  kind = asked;
  step = 'ready';
  problem = '';
  $('title').textContent = t('comment.title', { n });
  $('text').value = '';
  $('live').srcObject = null;
  dialog.showModal();
  if (kind === 'text') $('text').focus();
  else {
    turnOn();
    shakeStrings($('strings'), recorder, () => dialog.open);
  }
  $('failed').textContent = '';
  render();
}

function render() {
  const done = step === 'take' || step === 'sending';
  dialog.dataset.step = step;
  $('writer').hidden = kind !== 'text';
  $('recorder').hidden = kind === 'text';
  $('stage').hidden = kind !== 'video' || done;
  $('take').hidden = !done;
  $('strings').hidden = done;
  $('controls').hidden = done;
  $('again').hidden = step !== 'take' && !problem;
  $('clock').hidden = step !== 'recording';
  $('rec').disabled = !recorder.stream;
  $('rec-label').textContent = step === 'recording' ? t('stop') : t('comment.start');
  $('problem').textContent = problem ? t(`camera.${problem}`) : '';
  $('text').readOnly = step === 'sending';
  $('sending').hidden = step !== 'sending';
  $('send').disabled = step === 'sending' || (kind !== 'text' && step !== 'take');
}

async function turnOn() {
  problem = '';
  if (!canRecord()) problem = 'unsupported';
  else {
    try {
      if (!await recorder.open(kind === 'video' ? undefined : null)) return;
      if (kind === 'video') {
        $('live').srcObject = recorder.stream;
        $('live').classList.toggle('mirrored', recorder.mirrored);
      }
    } catch (error) {
      problem = problemOf(error);
    }
  }
  render();
}

$('rec').addEventListener('click', async () => {
  if (step === 'recording') { recorder.stop(); return; }
  try {
    const recording = recorder.record({ picture: 1_000_000 });
    step = 'recording';
    runClock($('clock'), () => step === 'recording');
    render();
    const blob = await recording;
    if (!dialog.open) return;
    take = { blob, url: URL.createObjectURL(blob) };
    const player = Object.assign(document.createElement(kind), { controls: true, playsInline: true, src: take.url });
    player.setAttribute('aria-label', t('take'));
    $('take').className = kind === 'video' ? 'stage' : 'sound';
    $('take').replaceChildren(player);
    step = 'take';
    recorder.close();
  } catch (error) {
    console.error(error);
    step = 'ready';
    problem = 'busy';
  }
  render();
});

function dropTake() {
  $('take').replaceChildren();
  if (take) URL.revokeObjectURL(take.url);
  take = null;
}
$('again').addEventListener('click', () => {
  dropTake();
  step = 'ready';
  render();
  turnOn();
});

function close() {
  step = 'ready';
  dropTake();
  $('text').value = '';
  recorder.close();
  $('live').srcObject = null;
  dialog.close();
}

$('send').addEventListener('click', async () => {
  const text = kind === 'text' ? $('text').value.trim() : '';
  if (kind === 'text' && !text) { $('text').focus(); return; }
  step = 'sending';
  $('failed').textContent = '';
  $('progress').removeAttribute('value');
  render();
  try {
    await send({ kind, text, blob: take?.blob }, (done) => { $('progress').value = done; });
    close();
  } catch (error) {
    step = kind === 'text' ? 'ready' : 'take';
    if (!error.code) console.error(error);
    $('failed').textContent = t(`error.${error.code ?? 'failed'}`);
    render();
  }
});

/** Cancel, or the Esc key: ask before throwing away something they made. */
function cancel() {
  if (step === 'sending') return;
  if ((take || step === 'recording' || $('text').value.trim()) && !confirm(t('comment.lose'))) return;
  close();
}
$('cancel').addEventListener('click', cancel);
dialog.addEventListener('cancel', (event) => { event.preventDefault(); cancel(); });
dialog.addEventListener('close', () => { if (step !== 'ready' || recorder.stream) close(); }); // closed by the browser itself
