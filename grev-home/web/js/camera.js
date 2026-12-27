// @ts-check
// The tablet's cameras (or a USB webcam): photos of letters, receipts and menus, and barcodes held up to it. Only on while
// it's being used; with no camera it's never offered. Chromium's own barcode reader is used where it has one; otherwise
// barcode-reader.js reads each frame here, and every few frames one goes to Grev Home for zbar too, which is better close up.
import { api } from './api.js';
import { h } from './ui.js';

/** @typedef {import('./photo-import.js').FoundItem} FoundItem */

/** The cameras there are. The browser can wait on the tablet for good, so an answer that's slow to come counts as none. */
const seen = async () => (await Promise.race([navigator.mediaDevices.enumerateDevices(),
  /** @type {Promise<never>} */ (new Promise((_, no) => { window.setTimeout(() => no(new Error('No answer about cameras.')), 3000); }))])).filter((d) => d.kind === 'videoinput');

/** Whether the tablet can see a camera. */
export async function hasCamera() {
  try { return (await seen()).length > 0; } catch { return false; }
}

const BARCODE = /^\d{8,14}$/;

/** The camera chosen last time, by name: the front one until another is picked. */
const CHOSEN = 'grev-camera';
const isFront = (/** @type {MediaDeviceInfo | undefined} */ camera) => !!camera && /front/i.test(camera.label);

/** What to do, a step at a time, while a barcode's looked for. The front camera can't focus close up: about 20 cm is best, which is where a barcode fits the outline. */
const FRONT_STEPS = [
  '⬆️ Hold the barcode up to the camera above the screen, about 20 cm away.',
  '🔲 Move it into the outline. Any way round is fine.',
  '✋ Hold it there for a second.',
  '↔️ Not reading? Move it back a little, or tilt it if it’s shiny.',
];
/** How much the front camera's picture is enlarged on the screen for a barcode (as in app.css), so it isn't held too close. */
const ZOOM = 2;
const STEP_MS = 5000;
/** A number that isn't certain from one picture has to turn up in others too, all within this long. */
const AGREE_MS = 15000;

/**
 * The camera's picture, to take a photo with (snap), or with found to watch for a barcode.
 * @param {{ hint: string, width: number, found?: (item: FoundItem) => void, ready?: () => void }} how
 * @returns {{ el: HTMLElement, stop: () => void, snap: () => Promise<Blob | null> }}
 */
export function tabletCamera({ hint, width, found: foundItem, ready }) {
  const video = /** @type {HTMLVideoElement} */ (h('video', { class: 'barcode-video', autoplay: true, playsinline: true }));
  video.muted = true;
  const words = h('p', { class: foundItem ? 'camera-words' : 'muted small', role: 'status' }, 'Starting the camera…');
  const flip = h('button', { hidden: true, onClick: () => {
    at = (at + 1) % cameras.length;
    try { localStorage.setItem(CHOSEN, cameras[at].label); } catch { /* only for now, then */ }
    start();
  } }, '🔄 Other camera');
  // For a barcode, what to do is said big, above the picture: it's read from arm's length.
  const el = h('div', { class: foundItem ? 'barcode-camera' : 'barcode-camera whole' }, foundItem ? words : '',
    h('div', { class: 'barcode-view' }, video, foundItem ? h('div', { class: 'barcode-aim' }) : ''), h('div', { class: 'row' }, foundItem ? '' : words, h('span', { class: 'spacer' }), flip));
  const Detector = /** @type {any} */ (window).BarcodeDetector;
  const detector = Detector ? new Detector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] }) : null;
  const canvas = document.createElement('canvas');
  /** @type {MediaStream | null} */
  let stream = null;
  /** @type {MediaDeviceInfo[]} */
  let cameras = [];
  let at = 0;
  let timer = 0;
  let done = false;
  let starts = 0;
  let since = 0;
  let looks = 0;
  let reads = 0;
  /** What zbar has found, looking by itself while the reader carries on. @type {FoundItem | null} */
  let other = null;
  let asking = false;
  /** Numbers read but not certain: when, and how much each counts. @type {{ code: string, at: number, worth: number }[]} */
  let maybe = [];
  /** When it last looked like a barcode. */
  let glimpsed = 0;
  /** @type {Worker | null} */
  let reader = null;
  if (foundItem && !detector) { try { reader = new Worker('js/barcode-worker.js', { type: 'module' }); } catch { /* zbar on its own */ } }

  const stop = () => { done = true; reader?.terminate(); clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); stream = null; };

  async function start() {
    // Only the newest start keeps its camera: one asked for before it (a quick second tap on Other camera) is stopped.
    const mine = ++starts;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    /** @type {MediaStream} */
    let got;
    try {
      if (!cameras.length) {
        cameras = await seen();
        let name = '';
        try { name = localStorage.getItem(CHOSEN) || ''; } catch { /* the front one */ }
        const chosen = cameras.findIndex((c) => name && c.label === name);
        at = Math.max(0, chosen >= 0 ? chosen : cameras.findIndex(isFront));
        if (done || mine !== starts) return;
      }
      const camera = cameras[at]?.deviceId ? cameras[at] : null;
      got = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { ...(camera ? { deviceId: { exact: camera.deviceId } } : { facingMode: 'environment' }), width: { ideal: width }, height: { ideal: Math.round(width * (foundItem ? 9 / 16 : 3 / 4)) } } });
    } catch {
      if (mine === starts) words.textContent = 'Couldn’t start the camera. Close anything else using it and try again.';
      return;
    }
    if (done || mine !== starts) { got.getTracks().forEach((t) => t.stop()); return; }
    stream = got;
    video.srcObject = stream;
    words.textContent = hint;
    if (ready) ready();
    // Names come once the camera's allowed.
    const found = await seen().catch(() => cameras);
    if (done || mine !== starts) return;
    cameras = found;
    flip.hidden = cameras.length < 2;
    const using = got.getVideoTracks()[0]?.getSettings().deviceId;
    at = Math.max(0, cameras.findIndex((c) => c.deviceId === using));
    // The front camera's picture is shown like a mirror, so moving left goes left. What's read is the right way round.
    el.classList.toggle('front', isFront(cameras[at]));
    since = Date.now();
    guide();
    clearTimeout(timer);
    timer = window.setTimeout(foundItem ? look : watch, 500);
  }

  /** What to do now, for a barcode at the front camera. */
  function guide() {
    if (!foundItem || !isFront(cameras[at])) return;
    if (Date.now() - glimpsed < 2000) { words.textContent = '👀 I can see it. Hold it still…'; return; }
    const step = Math.floor((Date.now() - since) / STEP_MS);
    // Once through them all, then the last three again: it's been held up by then.
    const say = FRONT_STEPS[step < FRONT_STEPS.length ? step : 1 + (step - 1) % (FRONT_STEPS.length - 1)];
    if (words.textContent !== say) words.textContent = say;
  }

  /** Turns the camera off if what it was in has gone (the page was changed, or the screen locked). */
  function watch() {
    if (done) return;
    if (!el.isConnected) { stop(); return; }
    timer = window.setTimeout(watch, 1000);
  }

  /** The picture now, as big as the camera gives it, or smaller. @param {number} [most] pixels across @param {number} [quality] @returns {Promise<Blob | null>} */
  async function snap(most = width, quality = 0.9) {
    if (!video.videoWidth) return null;
    const scale = Math.min(1, most / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  }

  /** What the reader makes of the picture now: a number, once it's certain or a few pictures agree. @returns {Promise<string | null>} */
  async function read() {
    const worker = reader;
    if (!worker) return null;
    // Mostly the middle, a bit more than is on the screen: it's quicker, and the lens is sharpest there. Now and then all of it.
    const part = isFront(cameras[at]) && ++reads % 4 ? 'middle' : 'whole';
    const [w, h] = [video.videoWidth, video.videoHeight];
    const high = Math.round((h / ZOOM) * 1.25);
    const wide = Math.min(w, Math.round((high * 4) / 3));
    const frame = part === 'middle' ? await createImageBitmap(video, (w - wide) >> 1, (h - high) >> 1, wide, high) : await createImageBitmap(video);
    /** @type {{ read: import('./barcode-reader.js').Read | null, sure: boolean, certain: boolean }} */
    const got = await new Promise((resolve, reject) => {
      worker.onmessage = (e) => resolve(e.data);
      worker.onerror = () => { reader = null; reject(new Error('The reader stopped.')); };
      // It's ended without an answer when the camera's put away.
      window.setTimeout(() => reject(new Error('The reader took too long.')), 10000);
      worker.postMessage({ frame, part }, [frame]);
    });
    if (!got.read) return null;
    const { code, fit, clear } = got.read;
    if (got.certain) return code;
    const worth = got.sure ? 2 : fit >= 0.9 && clear >= 1.3 ? 1 : 0;
    if (!worth) return null;
    glimpsed = Date.now();
    maybe = [...maybe.filter((m) => Date.now() - m.at < AGREE_MS), { code, at: Date.now(), worth }];
    return maybe.reduce((sum, m) => sum + (m.code === code ? m.worth : 0), 0) >= 3 ? code : null;
  }

  /** One look at the camera. */
  async function look() {
    if (done) return;
    if (!el.isConnected) { stop(); return; }
    guide();
    let item = null;
    if (!document.hidden && video.videoWidth) {
      try {
        if (detector) {
          const code = (await detector.detect(video)).map((/** @type {{ rawValue: string }} */ c) => c.rawValue).find((/** @type {string} */ c) => BARCODE.test(c));
          if (code) item = await api.lookUpBarcode(code);
        } else {
          const code = await read();
          if (code) item = await api.lookUpBarcode(code);
          if (!item && other) item = other;
          // The whole picture, hardly squashed: a barcode at arm's length is only just big enough to read. The reader doesn't wait for it.
          if (!item && !asking && (!reader || looks++ % 6 === 0)) {
            asking = true;
            const ask = snap(width, 0.92).then((frame) => (frame ? api.scanBarcode(frame) : null)).then((got) => { other = got; }, () => {}).finally(() => { asking = false; });
            if (!reader) { await ask; item = other; }
          }
        }
      } catch { /* the next look */ }
    }
    if (done) return;
    if (item && foundItem) {
      stop();
      el.classList.add('got');
      words.textContent = '✅ Got it! You can put it down.';
      window.setTimeout(() => { if (el.isConnected) foundItem(item); }, 500);
      return;
    }
    guide();
    timer = window.setTimeout(look, 30);
  }

  start();
  return { el, stop, snap };
}
