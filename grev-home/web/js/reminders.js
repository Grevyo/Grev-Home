// @ts-check
// Reminders on every screen (the lock screen too): calendar events ten minutes before they start, and the family's
// own reminders ("Call the dentist" at 15:00) when they are due. A banner with a chime stays until it is tapped.
import { api } from './api.js';
import { h, formatTime } from './ui.js';
import { state } from './main.js';
import { loadEvents, startOfDay, addDays, eventStart } from './cal.js';

const EVENT_LEAD_MS = 10 * 60 * 1000;
/** Reminders already shown (by event or record id and time), so each shows once, even after Grev Home restarts. */
const shown = (() => {
  /** @type {Set<string>} */
  let keys;
  try { keys = new Set(JSON.parse(localStorage.getItem('reminders-shown') || '[]')); } catch { keys = new Set(); }
  return {
    has: (/** @type {string} */ k) => keys.has(k),
    add: (/** @type {string} */ k) => {
      keys.add(k);
      localStorage.setItem('reminders-shown', JSON.stringify([...keys].slice(-200)));
    },
  };
})();
/** @type {AudioContext | null} */
let audio = null;

function chime() {
  try {
    audio = audio || new AudioContext();
    const now = audio.currentTime;
    [660, 880, 990].forEach((f, i) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, now + i * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.35, now + i * 0.22 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.22 + 0.5);
      osc.connect(gain).connect(audio.destination);
      osc.start(now + i * 0.22);
      osc.stop(now + i * 0.22 + 0.55);
    });
  } catch { /* no sound device */ }
}

/** @param {string} icon @param {string} title @param {string} detail @param {string | null} colour */
function banner(icon, title, detail, colour) {
  let host = document.getElementById('reminders');
  if (!host) { host = h('div', { id: 'reminders' }); document.body.append(host); }
  const el = h('button', { class: 'reminder', style: colour ? { borderLeftColor: colour } : {}, onClick: () => el.remove() },
    h('span', { class: 'reminder-icon' }, icon),
    h('span', { class: 'reminder-text' }, h('b', null, title), h('span', null, detail)),
    h('span', { class: 'reminder-ok' }, 'OK'));
  host.append(el);
  chime();
  // Wake a sleeping screen so the reminder is seen.
  const sleep = document.getElementById('sleep');
  if (sleep && sleep.classList.contains('on')) sleep.dispatchEvent(new PointerEvent('pointerdown'));
}

/** HH:mm today, as a time. @param {string} day yyyy-MM-dd @param {string} hhmm */
function at(day, hhmm) {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
}

const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

async function check() {
  const status = state.status;
  if (!status || !status.setupComplete || state.screen === 'installer' || state.screen === 'setup') return;
  const now = Date.now();
  const nameOf = (/** @type {string | null} */ id) => (id ? (status.members.find((m) => m.grevId === id) || { name: '' }).name : '');
  const colourOf = (/** @type {string | null} */ id) => (id ? (status.members.find((m) => m.grevId === id) || { colour: null }).colour : null);
  try {
    const today = startOfDay(new Date());
    const events = await loadEvents(today, addDays(today, 1));
    for (const e of events) {
      if (e.allDay) continue;
      const start = eventStart(e).getTime();
      const key = `event:${e.id}:${e.start}`;
      if (start - now <= EVENT_LEAD_MS && start - now > -60000 && !shown.has(key)) {
        shown.add(key);
        const mins = Math.max(0, Math.round((start - now) / 60000));
        const who = nameOf(e.memberId);
        banner('📅', e.title, `${mins === 0 ? 'Starting now' : `In ${mins} minute${mins === 1 ? '' : 's'}`} · ${formatTime(eventStart(e), status.timeFormat)}${who ? ` · ${who}` : ''}${e.location ? ` · ${e.location}` : ''}`, colourOf(e.memberId));
      }
    }
  } catch { /* calendar not reachable just now */ }
  try {
    const { records } = await api.records('reminder');
    for (const { record, due } of records) {
      if (record.done || !due || due !== todayKey() || !record.extra.time) continue;
      const when = at(due, record.extra.time).getTime();
      const key = `reminder:${record.id}:${due}`;
      if (when <= now && now - when < 30 * 60000 && !shown.has(key)) {
        shown.add(key);
        const who = nameOf(record.memberId);
        banner(record.extra.emoji || '🔔', record.title, `${record.extra.time}${who ? ` · for ${who}` : ''}${record.body ? ` · ${record.body}` : ''}`, colourOf(record.memberId));
      }
    }
  } catch { /* agent restarting */ }
}

let started = false;
export function startReminders() {
  if (started) return;
  started = true;
  check();
  setInterval(check, 30 * 1000);
}
