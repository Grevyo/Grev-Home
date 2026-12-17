// @ts-check
// Drawings and recorded messages on notes: shown and played wherever the note is (the message board, the lock screen, a message for you).
import { api } from './api.js';
import { h, toast } from './ui.js';
import { state } from './main.js';

/** @typedef {{ id: string, title: string, extra: Record<string, string> }} Note */

/** The drawing on a note, if it has one. @param {Note} note */
export const drawingOf = (note) => (note.extra.drawing ? h('img', { class: 'note-drawing', src: api.noteMediaSrc(note.extra.drawing), alt: note.title }) : '');

/** What a note says under its drawing or recording: nothing when it's only the words it was given. @param {Note} note */
export const wordsOf = (note) => ((note.extra.drawing && note.title === 'A drawing') || (note.extra.voice && note.title === 'A voice message') ? '' : note.title);

/** @param {number} seconds */
export const length = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;

/** Played to the end: it's done with, if it was for everyone or for whoever's signed in. The sender hearing their own doesn't count.
 * @param {any} note @param {() => void} after */
export async function heard(note, after) {
  if (note.done || (note.extra.to && (!state.member || state.member.grevId !== note.extra.to))) return;
  await api.completeRecord(note.id).catch(() => {});
  after();
}

/** Only one plays at a time. @type {HTMLAudioElement | null} */
let playing = null;

/** A recorded message's play button, if it has one. @param {Note} note @param {() => void} [heard] once it has played to the end */
export function voiceOf(note, heard) {
  if (!note.extra.voice) return '';
  return playButton(api.noteMediaSrc(note.extra.voice), Number(note.extra.seconds || 0), heard);
}

/** @param {string} src @param {number} seconds @param {() => void} [heard] */
export function playButton(src, seconds, heard) {
  /** @type {HTMLAudioElement | null} */
  let audio = null;
  const words = h('span', null, `▶ Play${seconds ? ` · ${length(seconds)}` : ''}`);
  const rest = () => { words.textContent = `▶ Play${seconds ? ` · ${length(seconds)}` : ''}`; el.classList.remove('on'); };
  // Not a button: it can be inside one (a note, the lock screen).
  const el = h('span', { class: 'voice-play', role: 'button', tabindex: '0', onClick: (/** @type {Event} */ e) => {
    e.stopPropagation();
    e.preventDefault();
    if (audio && !audio.paused) { audio.pause(); audio.currentTime = 0; rest(); return; }
    if (playing) playing.pause();
    if (!audio) {
      audio = new Audio(src);
      audio.addEventListener('ended', () => { rest(); if (heard) heard(); });
      audio.addEventListener('pause', rest);
    }
    playing = audio;
    audio.play().then(() => { words.textContent = '■ Stop'; el.classList.add('on'); }, () => { rest(); toast('That recording couldn’t be played.'); });
  } }, words);
  return el;
}

/** Stops whatever is playing, when the screen changes. */
export function hush() { if (playing) playing.pause(); playing = null; }
