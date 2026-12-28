// @ts-check
// Reminders on every screen (the lock screen too): calendar events ten minutes before they start (or when they say), and the family's
// own reminders ("Call the dentist" at 15:00) when they are due. A banner with a chime stays until it is tapped.
// Alarms ring full screen until someone taps Stop or Snooze. A banner also warns when rain is on the way.
import { api } from './api.js';
import { onChange } from './changes.js';
import { h, formatTime, toast } from './ui.js';
import { state, awayToday, go } from './main.js';
import { addNotification } from './notifications.js';
import { loadEvents, startOfDay, addDays, eventStart, duration } from './cal.js';
import { isNightTime } from './appearance.js';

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
    /** So it's asked again. */
    delete: (/** @type {string} */ k) => { keys.delete(k); },
  };
})();
/** @type {AudioContext | null} */
let audio = null;

/** Three rising notes. */
export function chime() {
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

/** @param {string} icon @param {string} title @param {string} detail @param {string | null} colour @param {boolean} [isPrivate] goes when the screen locks @param {() => void} [open] what tapping it opens
 * @param {{ label: string, run: () => void }} [answer] a second button, beside OK */
function banner(icon, title, detail, colour, isPrivate, open, answer) {
  let host = document.getElementById('reminders');
  if (!host) { host = h('div', { id: 'reminders' }); document.body.append(host); }
  const el = h(answer ? 'div' : 'button', { class: isPrivate ? 'reminder private' : 'reminder', style: colour ? { borderLeftColor: colour } : {}, onClick: () => { el.remove(); if (open) open(); } },
    h('span', { class: 'reminder-icon' }, icon),
    h('span', { class: 'reminder-text' }, h('b', null, title), h('span', null, detail)),
    answer ? h('button', { onClick: () => el.remove() }, 'Not now') : null,
    answer ? h('button', { class: 'primary', onClick: () => { answer.run(); } }, answer.label) : h('span', { class: 'reminder-ok' }, open ? 'Open' : 'OK'));
  host.append(el);
  addNotification(icon, title, detail, !!isPrivate);
  chime();
  // Wake a sleeping screen so the reminder is seen.
  const sleep = document.getElementById('sleep');
  if (sleep && sleep.classList.contains('on')) sleep.dispatchEvent(new PointerEvent('pointerdown'));
}

/** Someone's own daily news is ready: told once, to them alone, and not when it's already open. */
async function dailyNews() {
  const me = state.member;
  if (!me) return;
  try {
    const { settings, editions } = await recent(`news:${me.grevId}`, () => api.news());
    if (!settings.on || state.member?.grevId !== me.grevId) return;
    for (const [kind, title] of [['day', 'Your news is ready'], ['week', 'Your week in the news is ready'], ['month', 'Your month in the news is ready']]) {
      const newest = editions.find((/** @type {any} */ e) => e.kind === kind);
      if (!newest || (kind === 'day' && !settings.daily) || Date.now() - new Date(newest.at).getTime() > 12 * 60 * 60 * 1000) continue;
      const key = `news:${newest.id}`;
      if (shown.has(key)) continue;
      shown.add(key);
      if (state.screen === 'news' || !newest.headline) continue;
      banner('📰', title, newest.headline, me.colour, true, () => go('news', kind));
    }
  } catch { /* the agent's restarting */ }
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
// Fetched again when something changes (the change feed), and every five minutes anyway for calendars that update by themselves.
const FETCH_EVERY = 5 * 60 * 1000;
/** @type {Map<string, { at: number, value: Promise<any> }>} */
const fetched = new Map();
onChange('data', (_, first) => { if (!first) fetched.clear(); });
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
  // Away on holiday: event alerts, leave-by times, reminders and alarms all wait until they're back.
  if (awayToday()) return;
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
  await leaveBy(now, nameOf, colourOf);
  await bedtime(status);
  useItUp();
  birthdays(status);
  weekAhead(status);
  if (!awayToday()) tomorrowsDinner(status);
  await dailyNews();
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
    /** Those due now and not taken, together for each person and time. @type {Map<string, { id: string, memberId: string | null, time: string, taken: boolean }[]>} */
    const waiting = new Map();
    for (const dose of await recent('doses', () => api.doses())) {
      const late = now - at(todayKey(), dose.time).getTime();
      if (dose.taken || late < 0 || late > 60 * 60000) continue;
      const key = `dose:${todayKey()}:${dose.time}:${dose.memberId || ''}:${late < 30 * 60000 ? 1 : 2}`; // asked again half an hour later
      waiting.set(key, [...(waiting.get(key) || []), dose]);
    }
    for (const [key, doses] of waiting) {
      if (shown.has(key)) continue;
      shown.add(key);
      const who = nameOf(doses[0].memberId);
      banner('💊', who ? `Medicine for ${who}` : 'Medicine time', `${formatTime(at(todayKey(), doses[0].time), status.timeFormat)}${doses.length > 1 ? ` · ${doses.length} medicines` : ''}`, colourOf(doses[0].memberId), false, undefined,
        { label: '✓ Taken', run: () => { Promise.all(doses.map((d) => api.takeDose(d.id, d.time, true))).catch(() => { shown.delete(key); toast('That wasn’t saved. Try again.'); }); } });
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

/** Places it couldn't work out a drive to, or the drive in minutes, by place. @type {Map<string, number | null>} */
const drives = new Map();
let leaveByOn = /** @type {boolean | null} */ (null);
let leaveByChecked = 0;

/**
 * Leave-by alerts (Settings → Location): for an event with a place in the next three hours, when it's time to leave
 * (the drive, plus five minutes), a banner and every Dot says so.
 * @param {number} now @param {(id: string | null) => string} nameOf @param {(id: string | null) => string | null} colourOf
 */
async function leaveBy(now, nameOf, colourOf) {
  try {
    if (leaveByOn === null || now - leaveByChecked > 10 * 60 * 1000) { leaveByOn = (await api.travel()).on; leaveByChecked = now; }
    if (!leaveByOn) return;
    const today = startOfDay(new Date());
    const events = await recent('events:', () => loadEvents(today, addDays(today, 2)));
    for (const e of events) {
      if (e.allDay || e.shift || e.private || !e.location || e.eventId.startsWith('home:')) continue;
      const start = eventStart(e).getTime();
      if (start <= now || start - now > 3 * 60 * 60 * 1000) continue;
      const key = `leave:${e.id}:${e.start}`;
      if (shown.has(key)) continue;
      if (!drives.has(e.location)) {
        const { time } = await api.travel(e.location);
        drives.set(e.location, time ? time.minutes : null);
      }
      const minutes = drives.get(e.location);
      if (!minutes) continue;
      if (now < start - (minutes + 5) * 60000) continue;
      shown.add(key);
      const who = e.people && e.people.length ? e.people.map(nameOf).join(', ') : nameOf(e.memberId);
      banner('🚗', `Time to leave for ${e.title}`, `About ${minutes} min drive · starts ${formatTime(eventStart(e), state.status ? state.status.timeFormat : '24h')}${who ? ` · ${who}` : ''}`, colourOf(e.memberId));
      api.announce(`Time to leave for ${e.title}${who ? `, ${who}` : ''}. It's about ${minutes} minutes' drive.`, []).catch(() => {});
    }
  } catch { /* no travel times just now */ }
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

/**
 * Bedtime wind-down: once, at the time set in Settings, a banner opens the routines, the screen dims and the Dots can say
 * so. The screen's brightness comes back the next morning, after the lock screen's own night dimming has finished.
 * @param {NonNullable<typeof state.status>} status
 */
async function bedtime(status) {
  const d = new Date();
  const kept = localStorage.getItem('bedtime-brightness');
  if (kept && localStorage.getItem('bedtime-day') !== todayKey() && d.getHours() >= 6 && !isNightTime(d, status.appearance)) {
    localStorage.removeItem('bedtime-brightness');
    api.setBrightness(Number(kept)).catch(() => {});
  }
  const bed = status.bedtime;
  if (!bed) return;
  const [hh, mm] = bed.time.split(':').map(Number);
  const late = d.getHours() * 60 + d.getMinutes() - (hh * 60 + mm);
  const key = `bedtime:${todayKey()}`;
  if (late < 0 || late > 30 || shown.has(key)) return;
  shown.add(key);
  banner('🌙', 'Bedtime', 'Time to wind down: teeth, pyjamas and a story', '#8B5CF6', false, () => go('routines'));
  if (bed.announce) api.announce('It’s bedtime. Time to get ready for bed.', []).catch(() => {});
  if (bed.dim) {
    try {
      const b = await api.brightness();
      if (b.available && b.percent > 30) {
        if (!localStorage.getItem('bedtime-brightness')) localStorage.setItem('bedtime-brightness', String(b.percent));
        localStorage.setItem('bedtime-day', todayKey());
        await api.setBrightness(30);
      }
    } catch { /* no brightness control here */ }
  }
}

/**
 * A look at the week ahead, once: Sunday at 6pm, unless the Week ahead page says otherwise. The Dots can read it out.
 * @param {NonNullable<typeof state.status>} status
 */
function weekAhead(status) {
  const at = status.weekSummary;
  const d = new Date();
  if (!at || !at.on || d.getDay() !== at.day) return;
  const [hh, mm] = at.time.split(':').map(Number);
  const late = d.getHours() * 60 + d.getMinutes() - (hh * 60 + mm);
  const key = `week-ahead:${todayKey()}`;
  if (late < 0 || late > 180 || shown.has(key)) return;
  shown.add(key);
  banner('🗓️', 'The week ahead', 'See what’s on, who’s working and what’s for tea this week', '#8B5CF6', false, () => go('week'));
  if (!at.announce || late > 15) return; // not read out hours later, when the screen comes back on
  api.weekSummary().then(({ spoken }) => say(spoken)).catch(() => {});
}

/** Said by every Dot. An announcement is 200 letters at most: whole sentences, a few at a time, and a longer one split between words. @param {string} spoken */
async function say(spoken) {
  let part = '';
  for (const sentence of spoken.split(/(?<=[.!?]) /).flatMap((s) => (s.length > 199 ? (s.match(/.{1,198}(?:\s|$)/g) || []).map((x) => x.trim()) : [s]))) {
    if (part && part.length + sentence.length > 199) { await api.announce(part, []); part = ''; }
    part = part ? `${part} ${sentence}` : sentence;
  }
  if (part) await api.announce(part, []);
}

/**
 * Dinner tomorrow, once each evening (7pm, unless Meals → Tomorrow says otherwise): ideas from what's in the house if nothing's
 * planned; if something is, what to take out of the freezer or buy for it, and nothing at all when it's all there.
 * @param {NonNullable<typeof state.status>} status
 */
async function tomorrowsDinner(status) {
  const at = status.mealIdeas;
  if (!at || !at.on) return;
  const d = new Date();
  const [hh, mm] = at.time.split(':').map(Number);
  const late = d.getHours() * 60 + d.getMinutes() - (hh * 60 + mm);
  const key = `tomorrow-dinner:${todayKey()}`;
  if (late < 0 || late > 120 || shown.has(key)) return;
  shown.add(key);
  const tell = (/** @type {string} */ title, /** @type {string} */ detail) => {
    banner('🍽️', title, detail, '#3EE08F', false, () => go('meals', 'tomorrow'));
    if (at.announce && late < 15) say(`${title}. ${detail}.`).catch(() => {});
  };
  try {
    let now = await api.tomorrowMeals();
    if (now.planned) {
      const buy = now.planned.needs.filter((/** @type {any} */ n) => ['out', 'short'].includes(n.state) && !n.listed).map((/** @type {any} */ n) => n.name);
      const jobs = [now.planned.defrost.length ? `Take ${now.planned.defrost.join(' and ')} out of the freezer` : '', buy.length ? `Buy ${buy.slice(0, 3).join(', ')}${buy.length > 3 ? ` and ${buy.length - 3} more` : ''}` : ''].filter(Boolean);
      if (jobs.length) tell(`Dinner tomorrow: ${now.planned.text}`, jobs.join('. '));
      return;
    }
    if (now.state !== 'ready') {
      await api.findTomorrowMeals();
      for (let tries = 0; tries < 60; tries++) {
        await new Promise((r) => setTimeout(r, 5000));
        now = await api.tomorrowMeals();
        if (now.state !== 'working') break;
      }
    }
    if (now.planned || !now.ideas || !now.ideas.length) return;
    const names = now.ideas.map((/** @type {any} */ i) => i.title);
    tell('What’s for dinner tomorrow?', `With what’s in: ${names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0]}`);
  } catch { /* another day */ }
}

/** Teatime: food near its date that nothing planned uses, once a day, with a recipe of the family's that would. */
async function useItUp() {
  const d = new Date();
  const key = `use-up:${todayKey()}`;
  if (d.getHours() < 16 || d.getHours() >= 19 || shown.has(key)) return;
  shown.add(key);
  try {
    const food = await api.useUp();
    if (!food.length) return;
    const idea = food.find((f) => f.recipe);
    const names = food.slice(0, 3).map((f) => f.name).join(', ');
    banner('⏳', 'Use it up', `${names}${food.length > 3 ? ` and ${food.length - 3} more` : ''} ${food.length === 1 ? 'is' : 'are'} near the date${idea ? `: how about ${idea.recipe}?` : ''}`, '#F59E0B', false, () => go('meals'));
  } catch { /* no supplies just now */ }
}

/**
 * Two weeks and three days before someone's birthday: a nudge, only while someone else is unlocked (so it stays a
 * surprise), that opens the wishlists.
 * @param {NonNullable<typeof state.status>} status
 */
function birthdays(status) {
  const viewer = state.member;
  if (!viewer) return;
  const today = startOfDay(new Date());
  for (const m of status.members) {
    if (!m.birthday || m.grevId === viewer.grevId) continue;
    const [, mm, dd] = m.birthday.split('-').map(Number);
    let next = new Date(today.getFullYear(), mm - 1, dd);
    if (next < today) next = new Date(today.getFullYear() + 1, mm - 1, dd);
    const days = Math.round((next.getTime() - today.getTime()) / 86400000);
    if (days !== 14 && days !== 3) continue;
    const key = `birthday:${m.grevId}:${next.getFullYear()}:${days}:${viewer.grevId}`;
    if (shown.has(key)) continue;
    shown.add(key);
    banner('🎂', `${m.name}’s birthday is in ${days === 14 ? 'two weeks' : 'three days'}`, 'See their wishlist for ideas', m.colour, true, () => go('records', 'wish'));
  }
}

let started = false;
export function startReminders() {
  if (started) return;
  started = true;
  check();
  setInterval(() => { check(); checkRain(); }, 15 * 1000);
}
