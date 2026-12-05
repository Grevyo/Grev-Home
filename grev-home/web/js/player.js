// @ts-check
// The radio player. It keeps playing while the family moves between screens, with a small "now playing" chip.
import { api } from './api.js';
import { h } from './ui.js';

/** @typedef {{ id: string, name: string, url: string, favicon: string | null, country: string | null, tags: string | null }} Station */

const audio = new Audio();
audio.preload = 'none';
/** @type {Station | null} */
let current = null;
/** @type {Set<() => void>} */
const listeners = new Set();
let chip = /** @type {HTMLElement | null} */ (null);

export const nowPlaying = () => current;
export const isPlaying = () => current !== null && !audio.paused;
/** @param {() => void} fn */
export function onPlayerChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const changed = () => { paintChip(); listeners.forEach((fn) => fn()); };

/** @param {Station} station */
export async function play(station) {
  current = station;
  // The browser won't play these straight from another website.
  audio.src = /\.m3u8(\?|$)/i.test(station.url) ? api.streamSrc(station.url) : station.url;
  try { await audio.play(); } catch { current = null; }
  changed();
}

export function stop() {
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  current = null;
  changed();
}

/** @param {number} v 0..1 */
export function setVolume(v) { audio.volume = Math.min(1, Math.max(0, v)); }
export const volume = () => audio.volume;

audio.addEventListener('error', () => { if (current) { current = null; changed(); } });
audio.addEventListener('playing', changed);
audio.addEventListener('waiting', changed);

/** Opens the radio screen (set by main.js, to avoid an import loop). @type {() => void} */
let openRadio = () => {};
/** @param {() => void} fn */
export function setRadioOpener(fn) { openRadio = fn; }

function paintChip() {
  if (!current) { chip?.remove(); chip = null; return; }
  if (!chip) { chip = h('div', { class: 'now-playing' }); document.body.append(chip); }
  chip.replaceChildren(
    h('button', { class: 'np-open', onClick: () => openRadio() }, current.favicon ? h('img', { src: current.favicon, alt: '', onError: (/** @type {Event} */ e) => /** @type {HTMLElement} */ (e.target).remove() }) : '📻',
      h('span', null, current.name)),
    h('button', { class: 'np-stop', onClick: stop }, '■'));
}
