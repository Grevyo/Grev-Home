// @ts-check
import { h } from './ui.js';

/** @typedef {{ title: () => string, paused: () => boolean, toggle: () => void, open: () => void, close: () => void }} Playback */
/** @type {Playback | null} */
let active = null;
export const mediaControls = h('div', { class: 'media-controls', hidden: true });
export function paintMedia() {
  const item = active;
  mediaControls.hidden = !item;
  if (!item) { mediaControls.replaceChildren(); return; }
  const paused = item.paused();
  mediaControls.replaceChildren(
    h('button', { class: 'media-title', onClick: item.open, title: item.title() }, item.title()),
    h('button', { 'aria-label': paused ? 'Play' : 'Pause', onClick: item.toggle }, paused ? '▶' : 'Ⅱ'),
    h('button', { 'aria-label': 'Close player', onClick: stopMedia }, '✕'));
}
export function stopMedia() {
  const old = active;
  active = null;
  old?.close();
  paintMedia();
}
/** Pauses what's playing, if anything ("pause" said to a Dot). */
export function pauseMedia() {
  if (active && !active.paused()) active.toggle();
  paintMedia();
}
/** @param {Playback} item */
export function startMedia(item) { stopMedia(); active = item; paintMedia(); }
/** @param {Playback} item */
export function forgetMedia(item) { if (active === item) { active = null; paintMedia(); } }
