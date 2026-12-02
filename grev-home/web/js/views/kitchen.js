// @ts-check
// Kitchen: big countdown timers with an alarm, readable from across the room.
// Timers live in the page, so they keep running while you use other screens (until the app restarts).
import { h, toast, openKeyboard } from '../ui.js';
import { go } from '../main.js';

/** @typedef {{ id: number, label: string, total: number, endsAt: number, pausedLeft: number | null, rang: boolean }} Timer */

/** @type {Timer[]} */
const timers = [];
let nextId = 1;
let ticker = 0;
/** @type {AudioContext | null} */
let audio = null;

const PRESETS = [1, 3, 5, 10, 15, 20, 30, 45, 60];

/** @param {Timer} t */
function left(t) { return t.pausedLeft !== null ? t.pausedLeft : Math.max(0, t.endsAt - Date.now()); }

/** @param {number} ms */
function clock(ms) {
  const total = Math.ceil(ms / 1000);
  const hh = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  const ss = total % 60;
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
}

function beep() {
  try {
    audio = audio || new AudioContext();
    const now = audio.currentTime;
    for (let i = 0; i < 3; i++) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, now + i * 0.35);
      gain.gain.exponentialRampToValueAtTime(0.5, now + i * 0.35 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.35 + 0.25);
      osc.connect(gain).connect(audio.destination);
      osc.start(now + i * 0.35);
      osc.stop(now + i * 0.35 + 0.3);
    }
  } catch { /* no sound device */ }
}

/** Runs in the background on every screen: rings finished timers until they are dismissed. */
function ensureTicker() {
  if (ticker) return;
  ticker = setInterval(() => {
    const ringing = timers.filter((t) => t.pausedLeft === null && left(t) === 0);
    ringing.forEach((t) => { if (!t.rang) { t.rang = true; toast(`⏰ ${t.label} is done!`); } });
    if (ringing.length && Math.floor(Date.now() / 1000) % 2 === 0) beep();
    document.body.classList.toggle('timer-ringing', ringing.length > 0);
    if (!timers.length) { clearInterval(ticker); ticker = 0; }
  }, 1000);
}

/** @param {number} minutes @param {string} [label] */
export function startTimer(minutes, label) {
  timers.push({ id: nextId++, label: label || `${minutes} min timer`, total: minutes * 60000, endsAt: Date.now() + minutes * 60000, pausedLeft: null, rang: false });
  ensureTicker();
}

export function activeTimers() { return timers.length; }

/** @param {HTMLElement} root */
export function renderKitchen(root) {
  const list = h('div', { class: 'timers' });

  const paint = () => {
    list.replaceChildren(...timers.map((t) => {
      const remaining = left(t);
      const done = remaining === 0 && t.pausedLeft === null;
      const pct = t.total ? Math.min(100, 100 - (remaining / t.total) * 100) : 100;
      return h('div', { class: done ? 'card timer ringing' : 'card timer' },
        h('div', { class: 'timer-label' }, t.label),
        h('div', { class: 'timer-time' }, done ? 'Done!' : clock(remaining)),
        h('div', { class: 'timer-bar' }, h('i', { style: { width: `${pct}%` } })),
        h('div', { class: 'row' },
          done ? null : h('button', { onClick: () => {
            if (t.pausedLeft === null) t.pausedLeft = left(t);
            else { t.endsAt = Date.now() + t.pausedLeft; t.pausedLeft = null; }
            paint();
          } }, t.pausedLeft === null ? '⏸ Pause' : '▶ Resume'),
          h('button', { onClick: () => {
            if (t.pausedLeft !== null) t.pausedLeft += 60000; else t.endsAt = Math.max(Date.now(), t.endsAt) + 60000;
            t.total += 60000; t.rang = false; paint();
          } }, '+1 min'),
          h('span', { class: 'spacer' }),
          h('button', { class: done ? 'primary' : 'danger', onClick: () => { timers.splice(timers.indexOf(t), 1); paint(); } }, done ? 'Stop' : 'Cancel')));
    }));
    if (!timers.length) list.append(h('div', { class: 'empty' }, h('div', { class: 'icon' }, '⏲️'), h('p', null, 'No timers running. Pick a time below.')));
  };

  const custom = () => openKeyboard({ title: 'Minutes, then a name (e.g. "12 pasta")', maxLength: 40, onDone: (text) => {
    const match = text.trim().match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
    if (!match || Number(match[1]) <= 0 || Number(match[1]) > 600) { toast('Start with the number of minutes, e.g. "12 pasta".'); return; }
    startTimer(Number(match[1]), match[2] ? match[2] : undefined);
    paint();
  } });

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('button', { onClick: () => go('home') }, '← Home'), h('span', { class: 'title' }, 'Kitchen timers')),
    list,
    h('div', { class: 'card' }, h('h2', null, 'New timer'),
      h('div', { class: 'choices presets' },
        ...PRESETS.map((m) => h('button', { class: 'choice', onClick: () => { startTimer(m); paint(); } }, m < 60 ? `${m} min` : '1 hour')),
        h('button', { class: 'choice', onClick: custom }, 'Other…')))));
  paint();
  const repaint = setInterval(paint, 500);
  return () => clearInterval(repaint);
}
