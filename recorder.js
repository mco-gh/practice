// The camera and microphone: a live picture, a recording, and how loud it is right now.

// MP4 first, as every browser and phone can play it.
const SOUND_TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
const TYPES = ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
const PICTURE = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
// Phones and laptops clean up sound for speech, which ruins a violin: "noise suppression"
// eats long notes and "auto gain" flattens every crescendo. So it's all off.
const SOUND = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

export const canRecord = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export class Recorder {
  #stream = null;
  #recorder = null;
  #context = null;
  #analyser = null;
  #samples = null;
  #awake = null;
  #opening = 0;

  get stream() { return this.#stream; }
  get recording() { return this.#recorder?.state === 'recording'; }
  /** Does the camera face the player, like a mirror? Laptops don't say, and always do. */
  get mirrored() { return this.#camera?.getSettings().facingMode !== 'environment'; }
  get #camera() { return this.#stream?.getVideoTracks()[0]; }

  /** Turn the camera and microphone on, or with null just the microphone. Returns false if close() was called meanwhile. */
  async open(video = { facingMode: 'user' }) {
    const turn = ++this.#opening;
    const stream = await navigator.mediaDevices.getUserMedia({ video: Boolean(video) && { ...PICTURE, ...video }, audio: SOUND });
    if (turn !== this.#opening) {
      stream.getTracks().forEach((track) => track.stop());
      return false;
    }
    this.#stop();
    this.#stream = stream;
    this.#context ??= new AudioContext();
    this.#context.resume();
    this.#analyser = new AnalyserNode(this.#context, { fftSize: 1024 });
    this.#samples = new Float32Array(this.#analyser.fftSize);
    this.#context.createMediaStreamSource(stream).connect(this.#analyser);
    return true;
  }

  async hasOtherCamera() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind === 'videoinput').length > 1;
  }

  /** Phones: front or back. Computers: the next camera in the list. */
  async switchCamera() {
    const { facingMode, deviceId } = this.#camera?.getSettings() ?? {};
    if (facingMode) return this.#swap({ facingMode: facingMode === 'environment' ? 'user' : 'environment' });
    const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput');
    const next = cameras[(cameras.findIndex((camera) => camera.deviceId === deviceId) + 1) % cameras.length];
    return this.#swap({ deviceId: { exact: next.deviceId } });
  }
  #swap(video) {
    this.#stop(); // many phones can't have two cameras on at once
    return this.open(video);
  }

  /** How loud it is, from 0 to 1. */
  level() {
    if (!this.#analyser) return 0;
    this.#analyser.getFloatTimeDomainData(this.#samples);
    const power = this.#samples.reduce((sum, x) => sum + x * x, 0) / this.#samples.length;
    return Math.min(1, Math.max(0, 1 + (10 * Math.log10(power + 1e-9)) / 55)); // -55 dB is silence
  }

  /** Start recording. The promise gives the video once stop() is called, or the camera goes. */
  record({ picture = 2_500_000 } = {}) {
    this.#context?.resume();
    const mimeType = (this.#camera ? TYPES : SOUND_TYPES).find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(this.#stream, { mimeType, videoBitsPerSecond: picture, audioBitsPerSecond: 192_000 });
    this.#recorder = recorder;
    navigator.wakeLock?.request('screen').then((lock) => { if (this.recording) this.#awake = lock; else lock.release(); }, () => {});
    return new Promise((resolve, reject) => {
      const parts = [];
      recorder.ondataavailable = (event) => { if (event.data.size) parts.push(event.data); };
      recorder.onstop = () => {
        this.#awake?.release();
        this.#awake = null;
        if (parts.length) resolve(new Blob(parts, { type: recorder.mimeType || mimeType }));
        else reject(new Error('nothing recorded'));
      };
      recorder.start(1000);
    });
  }
  stop() { if (this.#recorder && this.#recorder.state !== 'inactive') this.#recorder.stop(); }

  #stop() {
    this.stop();
    this.#stream?.getTracks().forEach((track) => track.stop());
    this.#stream = null;
    this.#analyser = null;
  }
  close() {
    this.#opening++;
    this.#stop();
    this.#context?.suspend();
  }
}

const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** Four strings, from G to E, that shake as loudly as the microphone hears. Runs until `isOn` says no. */
export function shakeStrings(svg, recorder, isOn) {
  const strings = [...svg.querySelectorAll('path')];
  let loud = 0;
  const draw = (now) => {
    if (!isOn()) return;
    loud = Math.max(recorder.level(), loud * 0.9);
    strings.forEach((path, i) => {
      const y = 8 + i * 16, swing = loud * (15 - i * 2) * (calm.matches ? 0.5 : Math.sin(now / (26 - i * 4) + i));
      path.setAttribute('d', `M0 ${y}Q300 ${y + swing} 600 ${y}`);
    });
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

/** Show how long it has been, as 1:05, until `isOn` says no. */
export function runClock(node, isOn) {
  const started = performance.now();
  const tick = () => {
    if (!isOn()) return;
    const seconds = Math.floor((performance.now() - started) / 1000);
    node.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    requestAnimationFrame(tick);
  };
  tick();
}

/** Ends the name of the message for a camera or microphone that won't start: 'camera.<problem>'. */
export const problemOf = (error) => ({ NotAllowedError: 'denied', NotFoundError: 'none', NotReadableError: 'busy' }[error.name] ?? 'busy');
