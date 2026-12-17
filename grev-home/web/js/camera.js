// @ts-check
// The tablet's cameras (or a USB webcam): photos of letters, receipts and menus, and barcodes held up to it. Only on while
// it's being used; with no camera it's never offered. Chromium's own barcode reader is used where it has one; otherwise a
// small frame goes to Grev Home every half a second for zbar to read, one at a time.
import { api } from './api.js';
import { h } from './ui.js';

/** @typedef {import('./photo-import.js').FoundItem} FoundItem */

/** Whether the tablet can see a camera. */
export async function hasCamera() {
  try { return (await navigator.mediaDevices.enumerateDevices()).some((d) => d.kind === 'videoinput'); } catch { return false; }
}

const BARCODE = /^\d{8,14}$/;

/**
 * The camera's picture, to take a photo with (snap), or with found to watch for a barcode.
 * @param {{ hint: string, width: number, found?: (item: FoundItem) => void, ready?: () => void }} how
 * @returns {{ el: HTMLElement, stop: () => void, snap: () => Promise<Blob | null> }}
 */
export function tabletCamera({ hint, width, found: foundItem, ready }) {
  const video = /** @type {HTMLVideoElement} */ (h('video', { class: 'barcode-video', autoplay: true, playsinline: true }));
  video.muted = true;
  const words = h('p', { class: 'muted small' }, 'Starting the camera…');
  const flip = h('button', { hidden: true, onClick: () => { at = (at + 1) % cameras.length; start(); } }, '🔄 Other camera');
  const el = h('div', { class: foundItem ? 'barcode-camera' : 'barcode-camera whole' }, h('div', { class: 'barcode-view' }, video, foundItem ? h('div', { class: 'barcode-aim' }) : ''), h('div', { class: 'row' }, words, h('span', { class: 'spacer' }), flip));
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

  const stop = () => { done = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); stream = null; };

  async function start() {
    // Only the newest start keeps its camera: one asked for before it (a quick second tap on Other camera) is stopped.
    const mine = ++starts;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    /** @type {MediaStream} */
    let got;
    try {
      const camera = cameras[at];
      got = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { ...(camera ? { deviceId: { exact: camera.deviceId } } : { facingMode: 'environment' }), width: { ideal: width } } });
    } catch {
      if (mine === starts) words.textContent = 'Couldn’t start the camera. Close anything else using it and try again.';
      return;
    }
    if (done || mine !== starts) { got.getTracks().forEach((t) => t.stop()); return; }
    stream = got;
    video.srcObject = stream;
    words.textContent = hint;
    if (ready) ready();
    // Names come once the camera's allowed; the back one first when there's a choice.
    const found = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    if (done || mine !== starts) return;
    cameras = found;
    flip.hidden = cameras.length < 2;
    const using = got.getVideoTracks()[0]?.getSettings().deviceId;
    at = Math.max(0, cameras.findIndex((c) => c.deviceId === using));
    clearTimeout(timer);
    timer = window.setTimeout(foundItem ? look : watch, 500);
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

  /** One look at the camera. */
  async function look() {
    if (done) return;
    if (!el.isConnected) { stop(); return; }
    let item = null;
    if (!document.hidden && video.videoWidth) {
      try {
        if (detector) {
          const code = (await detector.detect(video)).map((/** @type {{ rawValue: string }} */ c) => c.rawValue).find((/** @type {string} */ c) => BARCODE.test(c));
          if (code) item = await api.lookUpBarcode(code);
        } else {
          // 800 pixels across is plenty for zbar, and quick to send.
          const frame = await snap(800, 0.75);
          if (frame) item = await api.scanBarcode(frame);
        }
      } catch { /* the next look */ }
    }
    if (done) return;
    if (item && foundItem) { stop(); foundItem(item); return; }
    timer = window.setTimeout(look, 500);
  }

  start();
  return { el, stop, snap };
}
