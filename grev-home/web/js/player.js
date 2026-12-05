// @ts-check
// The radio player. It keeps playing while the family moves between screens, with a small "now playing" chip.
import { api } from './api.js';
import { startMedia, forgetMedia, paintMedia } from './media-controls.js';

/** @typedef {{ id: string, name: string, url: string, favicon: string | null, country: string | null, tags: string | null }} Station */

const audio = new Audio();
audio.preload = 'none';
/** @type {Station | null} */
let current = null;
/** @type {Set<() => void>} */
const listeners = new Set();
const session = {
  title: () => current?.name || 'Radio', paused: () => audio.paused,
  toggle: () => { if (audio.paused) audio.play().catch(stop); else audio.pause(); },
  open: () => openRadio(), close: stop,
};

export const nowPlaying = () => current;
export const isPlaying = () => current !== null && !audio.paused;
/** @param {() => void} fn */
export function onPlayerChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const changed = () => { paintMedia(); listeners.forEach((fn) => fn()); };

/** @param {Station} station */
export async function play(station) {
  startMedia(session);
  current = station;
  // The browser won't play these straight from another website.
  audio.src = /\.m3u8(\?|$)/i.test(station.url) ? api.streamSrc(station.url) : station.url;
  try { await audio.play(); } catch { if (current === station) stop(); }
  changed();
}

export function stop() {
  forgetMedia(session);
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  current = null;
  changed();
}

/** @param {number} v 0..1 */
export function setVolume(v) { audio.volume = Math.min(1, Math.max(0, v)); }
export const volume = () => audio.volume;

audio.addEventListener('error', () => { if (current && audio.error) stop(); });
audio.addEventListener('pause', changed);
audio.addEventListener('playing', changed);
audio.addEventListener('waiting', changed);

/** Opens the radio screen (set by main.js, to avoid an import loop). @type {() => void} */
let openRadio = () => {};
/** @param {() => void} fn */
export function setRadioOpener(fn) { openRadio = fn; }
