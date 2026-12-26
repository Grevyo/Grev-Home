// @ts-check
// Kitchen: big countdown timers with an alarm, readable from across the room.
// Timers live in the page, so they keep running while you use other screens (until the app restarts).
import { h, toast, openKeyboard } from '../ui.js';
import { go, state } from '../main.js';
import { openRecords } from './family.js';

/** @typedef {{ id: number, label: string, total: number, endsAt: number, pausedLeft: number | null, rang: boolean }} Timer */

/** @type {Timer[]} */
const timers = [];
let nextId = 1;
let ticker = 0;
/** @type {AudioContext | null} */
let audio = null;

const PRESETS = [1, 3, 5, 10, 15, 20, 30, 45, 60];
/** Named timers for cooking and for the family. [icon, label, minutes] */
const NAMED = /** @type {[string, [string, string, number][]][]} */ ([
  ['Cooking', [['🥚', 'Soft-boiled egg', 6], ['🥚', 'Hard-boiled egg', 10], ['🍝', 'Pasta', 11], ['🍚', 'Rice', 12], ['🥦', 'Steamed veg', 8], ['🍟', 'Oven chips', 20],
    ['🍕', 'Pizza', 14], ['🥔', 'Jacket potato', 60], ['🍗', 'Chicken breasts', 25], ['🍞', 'Bread to rise', 45], ['🍪', 'Biscuits', 12], ['☕', 'Tea to brew', 4]]],
  ['Family', [['🪥', 'Brush teeth', 2], ['📺', 'Screen time', 30], ['📚', 'Homework', 20], ['🎹', 'Practice', 15], ['🛁', 'Bath time', 20], ['🌙', 'Bedtime', 15],
    ['🧹', 'Tidy up', 10], ['🧘', 'Calm down', 5], ['👕', 'Washing machine', 60]]],
]);

/** Stopwatch: started at, and time already counted before a pause. */
const stopwatch = { startedAt: 0, counted: 0, running: false, laps: /** @type {number[]} */ ([]) };
const watchTime = () => stopwatch.counted + (stopwatch.running ? Date.now() - stopwatch.startedAt : 0);
/** @param {number} ms */
const watchText = (ms) => { const cs = Math.floor(ms / 10) % 100; return `${clock(Math.floor(ms / 1000) * 1000)}.${String(cs).padStart(2, '0')}`; };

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
    paintChip();
    if (!timers.length) { clearInterval(ticker); ticker = 0; }
  }, 1000);
}

/** A small floating chip with the running timers, on every screen except the timers screen itself. */
function paintChip() {
  let chip = document.getElementById('timer-chip');
  if (!timers.length || state.screen === 'kitchen' || state.screen === 'videos') { chip?.remove(); return; }
  if (!chip) {
    chip = h('button', { id: 'timer-chip', onClick: () => go('kitchen') });
    document.body.append(chip);
  }
  const shown = timerSummaries().slice(0, 2);
  chip.classList.toggle('ringing', shown.some((t) => t.done));
  chip.replaceChildren(...shown.map((t) => h('span', null, `⏲️ ${t.label} `, h('b', null, t.text))),
    timers.length > 2 ? h('span', { class: 'muted' }, `+${timers.length - 2}`) : '');
}

/** Running timers, soonest first, for other screens to show. */
export function timerSummaries() {
  return [...timers].sort((a, b) => left(a) - left(b)).map((t) => {
    const done = t.pausedLeft === null && left(t) === 0;
    return { id: t.id, label: t.label, text: done ? 'Done!' : t.pausedLeft !== null ? `${clock(left(t))} ⏸` : clock(left(t)), done };
  });
}

/** Stops a timer (e.g. from the YouTube Kitchen's timer panel). @param {number} id */
export function stopTimer(id) {
  const index = timers.findIndex((t) => t.id === id);
  if (index >= 0) timers.splice(index, 1);
  paintChip();
}

/** @param {number} minutes @param {string} [label] */
export function startTimer(minutes, label) {
  timers.push({ id: nextId++, label: label || `${minutes} min timer`, total: minutes * 60000, endsAt: Date.now() + minutes * 60000, pausedLeft: null, rang: false });
  ensureTicker();
}

/** Starts a timer the agent asked for. @param {string} seconds @param {string} label */
export function startTimerFor(seconds, label) {
  const n = Number(seconds);
  if (n >= 1 && n <= 24 * 3600) startTimer(n / 60, label);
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

  const watchFace = h('div', { class: 'timer-time watch-time' });
  const watchButtons = h('div', { class: 'row' });
  const lapList = h('div', { class: 'muted laps' });
  const paintWatch = () => {
    watchFace.textContent = watchText(watchTime());
    watchButtons.replaceChildren(
      h('button', { class: stopwatch.running ? '' : 'primary', onClick: () => {
        if (stopwatch.running) { stopwatch.counted = watchTime(); stopwatch.running = false; } else { stopwatch.startedAt = Date.now(); stopwatch.running = true; }
        paintWatch();
      } }, stopwatch.running ? '⏸ Stop' : '▶ Start'),
      stopwatch.running ? h('button', { onClick: () => { stopwatch.laps.unshift(watchTime()); paintWatch(); } }, '🏁 Lap') : '',
      !stopwatch.running && watchTime() > 0 ? h('button', { onClick: () => { stopwatch.counted = 0; stopwatch.laps = []; paintWatch(); } }, '↺ Reset') : '');
    lapList.replaceChildren(...stopwatch.laps.slice(0, 5).map((l, i) => h('div', null, `Lap ${stopwatch.laps.length - i}: ${watchText(l)}`)));
  };

  root.append(h('div', { class: 'screen kitchen-screen' },
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'Timers'), h('span', { class: 'spacer' }),
      h('button', { onClick: () => openRecords('alarm') }, '⏰ Alarms')),
    list,
    h('div', { class: 'card' }, h('h2', null, 'New timer'),
      h('div', { class: 'choices presets' },
        ...PRESETS.map((m) => h('button', { class: 'choice', onClick: () => { startTimer(m); paint(); } }, m < 60 ? `${m} min` : '1 hour')),
        h('button', { class: 'choice', onClick: custom }, 'Other…')),
      ...NAMED.flatMap(([group, items]) => [
        h('div', { class: 'label' }, group),
        h('div', { class: 'choices presets' }, ...items.map(([icon, label, m]) =>
          h('button', { class: 'choice', onClick: () => { startTimer(m, `${icon} ${label}`); paint(); } }, `${icon} ${label} · ${m < 60 ? `${m}m` : `${m / 60}h`}`))),
      ])),
    h('div', { class: 'card stopwatch' }, h('h2', null, '⏱️ Stopwatch'), watchFace, watchButtons, lapList)));
  paint();
  paintWatch();
  const repaint = setInterval(() => { paint(); if (stopwatch.running) paintWatch(); }, 500);
  return () => clearInterval(repaint);
}
