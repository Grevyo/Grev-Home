// @ts-check
// Reminders on every screen (the lock screen too): calendar events ten minutes before they start (or when they say), and the family's
// own reminders ("Call the dentist" at 15:00) when they are due. A banner with a chime stays until it is tapped.
// Alarms ring full screen until someone taps Stop or Snooze. A banner also warns when rain is on the way.
import { api } from './api.js';
import { h, formatTime } from './ui.js';
import { state } from './main.js';
import { addNotification } from './notifications.js';
import { loadEvents, startOfDay, addDays, eventStart, duration } from './cal.js';

const EVENT_LEAD = 10; // minutes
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

/** @param {string} icon @param {string} title @param {string} detail @param {string | null} colour @param {boolean} [isPrivate] goes when the screen locks */
function banner(icon, title, detail, colour, isPrivate) {
  let host = document.getElementById('reminders');
  if (!host) { host = h('div', { id: 'reminders' }); document.body.append(host); }
  const el = h('button', { class: isPrivate ? 'reminder private' : 'reminder', style: colour ? { borderLeftColor: colour } : {}, onClick: () => el.remove() },
    h('span', { class: 'reminder-icon' }, icon),
    h('span', { class: 'reminder-text' }, h('b', null, title), h('span', null, detail)),
    h('span', { class: 'reminder-ok' }, 'OK'));
  host.append(el);
  addNotification(icon, title, detail, !!isPrivate);
  chime();
  // Wake a sleeping screen so the reminder is seen.
  const sleep = document.getElementById('sleep');
  if (sleep && sleep.classList.contains('on')) sleep.dispatchEvent(new PointerEvent('pointerdown'));
}

/** Snoozed alarms: record id → when to ring again. */
const snoozed = new Map();
/** @type {string | null} the alarm ringing now */
let ringing = null;
const SNOOZE_MS = 9 * 60 * 1000;

/** Rings an alarm full screen until Stop or Snooze (or for ten minutes). @param {any} alarm */
function ringAlarm(alarm) {
  if (ringing) return;
  ringing = alarm.id;
  const time = h('div', { class: 'alarm-time' });
  const tickClock = () => { time.textContent = formatTime(new Date(), state.status ? state.status.timeFormat : '24h'); };
  tickClock();
  const layer = h('div', { class: 'alarm-ring' });
  const stop = () => { clearInterval(sound); clearInterval(clock); clearTimeout(giveUp); layer.remove(); ringing = null; setTimeout(check, 1000); };
  const sound = setInterval(chime, 1500);
  const clock = setInterval(tickClock, 5000);
  const giveUp = setTimeout(stop, 10 * 60 * 1000);
  layer.append(
    h('div', { class: 'alarm-emoji' }, alarm.extra.emoji || '⏰'),
    time,
    h('div', { class: 'alarm-label' }, alarm.title),
    h('div', { class: 'alarm-buttons' },
      h('button', { class: 'alarm-snooze', onClick: () => { snoozed.set(alarm.id, Date.now() + SNOOZE_MS); stop(); } }, '😴 Snooze 9 min'),
      h('button', { class: 'alarm-stop', onClick: stop }, 'Stop')));
  document.body.append(layer);
  chime();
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

// The times are checked every 15 seconds so nothing rings late, but what's due is only fetched once a minute: building
// the calendar is the agent's heaviest job, and the tablet asks around the clock.
const FETCH_EVERY = 60 * 1000;
/** @type {Map<string, { at: number, value: Promise<any> }>} */
const fetched = new Map();
/**
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} load
 * @returns {Promise<T>}
 */
function recent(key, load) {
  const kept = fetched.get(key);
  if (kept && Date.now() - kept.at < FETCH_EVERY) return kept.value;
  const value = load();
  fetched.set(key, { at: Date.now(), value });
  value.catch(() => fetched.delete(key)); // try again next time
  return value;
}

async function check() {
  const status = state.status;
  if (!status || !status.setupComplete || state.screen === 'installer' || state.screen === 'setup') return;
  const now = Date.now();
  const nameOf = (/** @type {string | null} */ id) => (id ? (status.members.find((m) => m.grevId === id) || { name: '' }).name : '');
  const colourOf = (/** @type {string | null} */ id) => (id ? (status.members.find((m) => m.grevId === id) || { colour: null }).colour : null);
  try {
    const today = startOfDay(new Date());
    const unlocked = () => (state.member ? state.member.grevId : null);
    const asker = unlocked();
    const events = await recent(`events:${asker || ''}`, // kept per person: private events are only ever theirs
       () => loadEvents(today, addDays(today, 2))); // an event can have a reminder the day before
    for (const e of events) {
      if (e.allDay || e.eventId.startsWith('home:') || e.shift || e.missed || (e.private && unlocked() !== asker)) continue; // locked, or someone else unlocked, while this was loading
      const start = eventStart(e).getTime();
      const due = (e.alerts && e.alerts.length ? e.alerts.filter((m) => m <= 1440) : [EVENT_LEAD]).filter((m) => start - now <= m * 60000);
      const key = `event:${e.id}:${e.start}:${Math.min(...due)}`;
      if (due.length && start - now > -60000 && !shown.has(key)) {
        shown.add(key);
        const mins = Math.max(0, Math.round((start - now) / 60000));
        const who = e.people && e.people.length ? e.people.map(nameOf).join(', ') : nameOf(e.memberId);
        banner('📅', e.title, `${mins === 0 ? 'Starting now' : `In ${duration(mins > 90 ? Math.round(mins / 60) * 60 : mins)}`} · ${formatTime(eventStart(e), status.timeFormat)}${who ? ` · ${who}` : ''}${e.location ? ` · ${e.location}` : ''}`, colourOf(e.memberId), e.private);
      }
    }
  } catch { /* calendar not reachable just now */ }
  try {
    const { records } = await recent('reminder', () => api.records('reminder'));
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
  try {
    const { records: alarms } = await recent('alarm', () => api.records('alarm'));
    const day = todayKey();
    const weekday = String(new Date().getDay());
    for (const { record } of alarms) {
      if (record.done || !record.extra.time) continue;
      if (record.extra.days && !record.extra.days.split(',').includes(weekday)) continue;
      const when = at(day, record.extra.time).getTime();
      const key = `alarm:${record.id}:${day}`;
      // While one alarm rings, others that fall due wait their turn (the next check runs as soon as it stops).
      if (when <= now && now - when < 15 * 60000 && !shown.has(key) && !ringing) { shown.add(key); ringAlarm(record); }
    }
    for (const [id, until] of snoozed) {
      if (until > now || ringing) continue;
      snoozed.delete(id);
      const again = alarms.find((/** @type {any} */ a) => a.record.id === id);
      if (again && !again.record.done) ringAlarm(again.record);
    }
  } catch { /* agent restarting */ }
}

/** Rain on the way: a banner when the next hour looks wet after a dry one, at most every three hours. */
let lastWeatherCheck = 0;
async function checkRain() {
  const now = new Date();
  if (!state.status || !state.status.setupComplete || Date.now() - lastWeatherCheck < 10 * 60 * 1000 || now.getHours() < 7 || now.getHours() >= 21) return;
  lastWeatherCheck = Date.now();
  try {
    const report = await api.weather();
    const hours = report && !report.stale ? report.hours : null;
    if (!hours || hours.length < 2 || hours[0].rainChance >= 50 || hours[1].rainChance < 70) return;
    const last = Number(localStorage.getItem('rain-alert') || 0);
    if (Date.now() - last < 3 * 60 * 60 * 1000) return;
    localStorage.setItem('rain-alert', String(Date.now()));
    banner('🌧️', 'Rain on the way', `Likely from about ${hours[1].time.slice(11, 16)}: bring the washing in and take a coat.`, '#2FC7FF');
  } catch { /* no weather just now */ }
}

let started = false;
export function startReminders() {
  if (started) return;
  started = true;
  check();
  setInterval(() => { check(); checkRain(); }, 15 * 1000);
}
