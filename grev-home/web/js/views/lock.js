// @ts-check
// Lock screen: big clock, date, weather, what is coming up, and the family members to unlock as.
// During the night hours (Settings → Display) it dims itself and turns the backlight down, and puts it back when
// unlocked. What's behind the clock, and how it looks, is in lock-scene.js.
import { tileMoments } from '../tile-moments.js';
import { api } from '../api.js';
import { celebrate } from './routines.js';
import { h, avatar, askPin, toast, formatTime, dateText } from '../ui.js';
import { state, unlockAs, recentSession } from '../main.js';
import { isNightTime } from '../appearance.js';
import { lockLayout, lockParts, lockScene } from '../lock-scene.js';
import { BOARDS } from '../lock-board.js';
import { drawingOf, voiceOf, wordsOf, hush } from '../note-media.js';
import { askFeeling } from './feelings.js';
import { absence, atSchool, DAY_OFF_REASONS, startOfDay, addDays, eventStart, eventEnd, eventColour, timeLabel, loadEvents, dayKey } from '../cal.js';

const NIGHT_BRIGHTNESS = 8;


/**
 * "Bins out tonight" from 4pm the day before until collection morning.
 * @param {{ daysAway: number, bins: { title: string, colour: string | null }[] } | null} next
 */
function binChip(next) {
  if (!next) return '';
  const hour = new Date().getHours();
  const show = (next.daysAway === 1 && hour >= 16) || (next.daysAway === 0 && hour < 11);
  if (!show) return '';
  return h('span', { class: 'lock-chip bins' },
    ...next.bins.map((b) => h('span', { class: 'dot', style: { background: b.colour || '#9AA4B2' } })),
    `🗑️  ${next.daysAway === 1 ? 'Bins out tonight' : 'Bin day today'}: ${next.bins.map((b) => b.title).join(', ')}`);
}

/** @param {HTMLElement} root */
export function renderLock(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const weather = h('div', { class: 'weather-line' });
  const upcoming = h('div', { class: 'lock-upcoming' });
  const screen = h('div', { class: 'screen lock center' });
  const scene = lockScene(screen, weather);
  /** @type {number | null} brightness before night dimming, to restore */
  let dayBrightness = null;

  const tick = () => {
    const now = new Date();
    scene.tick();
    const night = isNightTime(now, status.appearance);
    if (night !== screen.classList.contains('night')) setNight(night);
  };

  /** @param {boolean} night */
  const setNight = async (night) => {
    screen.classList.toggle('night', night);
    scene.night(night);
    try {
      if (night) {
        const b = await api.brightness();
        if (b.available && b.percent > NIGHT_BRIGHTNESS) { dayBrightness = b.percent; await api.setBrightness(NIGHT_BRIGHTNESS); }
      } else if (dayBrightness !== null) {
        await api.setBrightness(dayBrightness);
        dayBrightness = null;
      }
    } catch { /* brightness not available here */ }
  };

  const loadUpcoming = async () => {
    try {
      const today = startOfDay(new Date());
      const now = Date.now();
      const [events, meals, bins, day] = await Promise.all([loadEvents(today, addDays(today, 1)), api.meals(dayKey(today), 1), api.nextBins().catch(() => null), api.briefing('').catch(() => null)]);
      // From the day's briefing: what to pack or take, school (lunches, homework, no school), and the freezer.
      // Confetti once on the day of a family birthday.
      if (day && !day.tomorrow && day.items.some((/** @type {any} */ i) => i.kind === 'birthday') && localStorage.getItem('birthday-cheer') !== dayKey(today)) {
        localStorage.setItem('birthday-cheer', dayKey(today));
        celebrate();
      }
      const todo = day ? day.items.filter((/** @type {any} */ i) => i.kind === 'birthday' || i.kind === 'bag' || i.kind === 'school' || i.icon === '🧊').slice(0, 4) : [];
      working = events.filter((e) => e.shift && new Date((e.was || e).start).getTime() <= now && new Date((e.was || e).end).getTime() > now);
      paintMembers();
      const next = events.filter((/** @type {any} */ e) => !e.allDay && !e.shift && eventEnd(e).getTime() > now).slice(0, 2);
      const allDay = events.filter((/** @type {any} */ e) => e.allDay && !e.shift && !/^home:(birthday|break):/.test(e.eventId)).slice(0, 1);
      const dinner = meals.find((/** @type {any} */ m) => m.slot === 'dinner');
      const away = status.holiday && dayKey(today) >= status.holiday.from && dayKey(today) <= status.holiday.to ? status.holiday : null;
      upcoming.replaceChildren(
        away ? h('span', { class: 'lock-chip' }, `🏖️  ${away.note || `Away until ${dateText(new Date(away.to), { weekday: 'long', day: 'numeric', month: 'short' })}`}`) : '',
        ...[...allDay, ...next].map((e) => h('span', { class: 'lock-chip' },
          h('span', { class: 'dot', style: { background: eventColour(e, status.members) } }), `${timeLabel(e, status.timeFormat, today)}  ${e.title}`)),
        dinner ? h('span', { class: 'lock-chip' }, `🍽️  ${dinner.text}`) : '',
        binChip(bins),
        ...todo.map((/** @type {any} */ i) => {
          const who = i.memberId ? status.members.find((m) => m.grevId === i.memberId) : null;
          const named = who && i.kind !== 'birthday'; // a birthday's text already says whose
          return h('span', { class: 'lock-chip' }, who ? h('span', { class: 'dot', style: { background: who.colour } }) : '', `${i.icon}  ${named ? `${who.name} · ` : ''}${i.text}`);
        }));
    } catch { upcoming.replaceChildren(); }
  };
  const loadWeather = async () => {
    try {
      const report = await api.weather();
      scene.weather(report);
      if (!report) { weather.replaceChildren(); return; }
      // The day's top tip (after 7pm, tomorrow's): umbrellas, frost, sun cream, a drying day.
      const tips = new Date().getHours() >= 19 ? report.tomorrowTips : report.tips;
      weather.replaceChildren(h('span', { class: 'weather-symbol', 'data-motion': report.now.code <= 1 ? 'rise' : 'pan' }, report.now.icon), `  ${Math.round(report.now.temperature)}°  ${report.now.summary}`,
        tips && tips.length ? h('div', { class: 'weather-tip' }, tips[0]) : '');
    } catch { weather.replaceChildren(); }
  };

  // The message board: pinned notes for everyone show under the clock; a note for one person puts 💌 on their
  // picture, and opens when they unlock.
  const notesRow = h('div', { class: 'lock-notes' });
  const membersRow = h('div', { class: 'members' });
  /** @type {any[]} */
  let notes = [];
  /** @type {import('../cal.js').CalEvent[]} the shifts happening now */
  let working = [];
  const forMember = (/** @type {string} */ id) => notes.filter((n) => n.extra.to === id && !n.done);
  /** Who's home, for those with a phone linked. @type {{ grevId: string, mac: string | null, home: boolean }[]} */
  let presence = [];
  const loadPresence = async () => { try { presence = (await api.presence()).people; paintMembers(); } catch { /* not known */ } };
  const paintMembers = () => membersRow.replaceChildren(
    ...status.members.map((m) => {
      const waiting = forMember(m.grevId).length;
      const shift = working.find((e) => e.memberId === m.grevId);
      const school = !!shift && atSchool(shift);
      const away = shift && (shift.absences || []).find((a) => !a.memberId || a.memberId === m.grevId);
      const here = presence.find((p) => p.grevId === m.grevId && p.mac);
      return h('button', { class: 'member', onClick: () => tryUnlock(m) },
        h('span', { class: 'member-pic' }, avatar(m, true), here ? h('span', { class: here.home ? 'member-home' : 'member-home out', title: here.home ? 'Home' : 'Out' }, here.home ? '🏠' : '🚶') : '', waiting ? h('span', { class: 'member-mail', title: `${waiting} message${waiting === 1 ? '' : 's'}` }, '💌') : ''), m.name,
        shift ? h('span', { class: 'muted small-text' }, away ? (away.why === 'sick' ? '🤒 Off sick' : DAY_OFF_REASONS.includes(away.why) ? absence(away.why, shift).join(' ') : `${absence(away.why, shift)[0]} Not at ${school ? 'school' : 'work'}`)
          : `${school ? '🏫 At school' : '💼 Working'} until ${formatTime(eventEnd(shift), status.timeFormat)}`) : '');
    }),
    h('button', { class: 'member', onClick: () => unlockAs(null) },
      h('span', { class: 'avatar big', style: { background: 'linear-gradient(135deg,#2fc7ff,#8b5cf6)' } }, '🏠'), 'Family'));
  const loadNotes = async () => {
    try {
      const today = dayKey(new Date());
      notes = (await api.records('note')).records.map((/** @type {any} */ x) => x.record).filter((/** @type {any} */ n) => !n.date || n.date >= today);
    } catch { notes = []; }
    const pinned = notes.filter((n) => n.pinned && !n.extra.to && !n.done).sort((a, b) => Number(!!b.extra.voice) - Number(!!a.extra.voice)).slice(0, 2);
    notesRow.replaceChildren(...pinned.map((n) => {
      const from = n.memberId ? status.members.find((m) => m.grevId === n.memberId) : null;
      return h('div', { class: 'lock-note', style: { background: n.extra.colour || '#F7D046' } }, n.extra.voice ? '' : '📌 ', drawingOf(n), wordsOf(n),
        // Everyone's message goes once somebody has heard it all.
        voiceOf(n, () => api.completeRecord(n.id).then(loadNotes, () => {})), from ? h('span', { class: 'lock-note-from' }, ` — ${from.name}`) : '');
    }));
    paintMembers();
  };

  /** Messages left for someone, shown once they've unlocked. @param {any} member */
  const showMessages = (member) => {
    const mine = forMember(member.grevId);
    if (!mine.length) { askFeeling(member); return; }
    /** Recorded ones wait until they've been played. @type {Set<string>} */
    const heard = new Set();
    const layer = h('div', { class: 'assistant-layer centre' });
    layer.append(h('div', { class: 'sheet messages-sheet' },
      h('h2', null, `💌 ${mine.length === 1 ? 'A message' : `${mine.length} messages`} for you, ${member.name}`),
      ...mine.map((n) => {
        const from = n.memberId ? status.members.find((m) => m.grevId === n.memberId) : null;
        return h('div', { class: 'message-note', style: { background: n.extra.colour || '#F7D046' } }, drawingOf(n), h('div', { class: 'note-text' }, wordsOf(n)), voiceOf(n, () => heard.add(n.id)), from ? h('div', { class: 'note-meta' }, `— ${from.name}`) : '');
      }),
      h('div', { class: 'row actions' }, h('button', { class: 'primary', onClick: async () => {
        layer.remove();
        hush();
        askFeeling(member);
        await Promise.all(mine.filter((n) => !n.extra.voice || heard.has(n.id)).map((n) => api.completeRecord(n.id).catch(() => null)));
      } }, 'Got it 👍'))));
    document.body.append(layer);
  };
  /** @param {any} member @param {string} session */
  const enter = (member, session) => { unlockAs(member, session); setTimeout(() => showMessages(member), 0); };

  /** @param {any} member */
  const tryUnlock = async (member) => {
    let session = '';
    /** @param {string | null} p */
    const check = async (p) => {
      try { session = (await api.unlock(member.grevId, p)).session; return null; }
      catch (e) { return /** @type {Error} */ (e).message; }
    };
    const before = recentSession(member.grevId);
    if (before) {
      try { enter(member, (await api.unlock(member.grevId, null, before)).session); return; } catch { /* ask for the PIN */ }
    }
    if (!member.hasPin) {
      const problem = await check(null);
      if (problem) toast(problem); else enter(member, session);
      return;
    }
    // A video playing behind the PIN pad makes the keys slow on the tablet, so it waits.
    scene.hold(true);
    const pin = await askPin(member, `Hi ${member.name}`, check).finally(() => scene.hold(false));
    if (pin) enter(member, session);
  };

  const parts = lockParts(scene);
  tick();
  loadWeather();
  loadUpcoming();
  paintMembers();
  loadNotes();
  loadPresence();
  const clock = setInterval(tick, 1000);
  const weatherTimer = setInterval(() => { loadWeather(); loadUpcoming(); loadNotes(); loadPresence(); }, 5 * 60 * 1000);

  screen.append(...lockLayout(scene.clock, membersRow, upcoming, notesRow));
  screen.append(h('div', { class: 'lock-switch' }, ...BOARDS.map(([id, icon, name]) => h('button', { 'aria-label': name, onClick: () => parts.show(id) }, icon))));
  root.append(screen);
  const stopMoments = tileMoments(screen);

  return () => {
    stopMoments();
    parts.stop();
    hush();
    scene.stop();
    clearInterval(clock);
    clearInterval(weatherTimer);
    if (dayBrightness !== null) api.setBrightness(dayBrightness).catch(() => {});
  };
}
