// @ts-check
// Lock screen: big clock, date, weather, what is coming up, and the family members to unlock as.
// During the night hours (Settings → Display) it dims itself and turns the backlight down, and puts it back when
// unlocked. By day the family's photos and videos (Settings → Photos) fade behind the clock.
import { api } from '../api.js';
import { celebrate } from './routines.js';
import { h, avatar, askPin, toast, formatTime, formatDate } from '../ui.js';
import { state, unlockAs, recentSession } from '../main.js';
import { isNightTime } from '../appearance.js';
import { mediaSrc } from './photos.js';
import { ABSENCES, startOfDay, addDays, eventStart, eventEnd, eventColour, timeLabel, loadEvents, dayKey } from '../cal.js';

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
  const time = h('div', { class: 'time' });
  const date = h('div', { class: 'date' });
  const weather = h('div', { class: 'weather-line' });
  const upcoming = h('div', { class: 'lock-upcoming' });
  const screen = h('div', { class: 'screen lock center' });
  /** @type {number | null} brightness before night dimming, to restore */
  let dayBrightness = null;

  const tick = () => {
    const now = new Date();
    time.textContent = formatTime(now, status.timeFormat);
    date.textContent = formatDate(now);
    const night = isNightTime(now, status.appearance);
    if (night !== screen.classList.contains('night')) setNight(night);
  };

  /** @param {boolean} night */
  const setNight = async (night) => {
    screen.classList.toggle('night', night);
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
      working = events.filter((e) => e.shift && eventStart(e).getTime() <= now && eventEnd(e).getTime() > now);
      paintMembers();
      const next = events.filter((/** @type {any} */ e) => !e.allDay && !e.shift && eventEnd(e).getTime() > now).slice(0, 2);
      const allDay = events.filter((/** @type {any} */ e) => e.allDay).slice(0, 1);
      const dinner = meals.find((/** @type {any} */ m) => m.slot === 'dinner');
      upcoming.replaceChildren(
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
      if (!report) { weather.replaceChildren(); return; }
      // The day's top tip (after 7pm, tomorrow's): umbrellas, frost, sun cream, a drying day.
      const tips = new Date().getHours() >= 19 ? report.tomorrowTips : report.tips;
      weather.replaceChildren(`${report.now.icon}  ${Math.round(report.now.temperature)}°  ${report.now.summary}`,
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
  const paintMembers = () => membersRow.replaceChildren(
    ...status.members.map((m) => {
      const waiting = forMember(m.grevId).length;
      const shift = working.find((e) => e.memberId === m.grevId);
      const school = !!shift && shift.eventId.startsWith('school:');
      const away = shift && (shift.absences || []).find((a) => !a.memberId || a.memberId === m.grevId);
      return h('button', { class: 'member', onClick: () => tryUnlock(m) },
        h('span', { class: 'member-pic' }, avatar(m, true), waiting ? h('span', { class: 'member-mail', title: `${waiting} message${waiting === 1 ? '' : 's'}` }, '💌') : ''), m.name,
        shift ? h('span', { class: 'muted small-text' }, away ? (away.why === 'sick' ? '🤒 Off sick' : `${ABSENCES[away.why][0]} Not at ${school ? 'school' : 'work'}`)
          : `${school ? '🏫 At school' : '💼 Working'} until ${formatTime(eventEnd(shift), status.timeFormat)}`) : '');
    }),
    h('button', { class: 'member', onClick: () => unlockAs(null) },
      h('span', { class: 'avatar big', style: { background: 'linear-gradient(135deg,#2fc7ff,#8b5cf6)' } }, '🏠'), 'Family'));
  const loadNotes = async () => {
    try {
      const today = dayKey(new Date());
      notes = (await api.records('note')).records.map((/** @type {any} */ x) => x.record).filter((/** @type {any} */ n) => !n.date || n.date >= today);
    } catch { notes = []; }
    const pinned = notes.filter((n) => n.pinned && !n.extra.to && !n.done).slice(0, 2);
    notesRow.replaceChildren(...pinned.map((n) => {
      const from = n.memberId ? status.members.find((m) => m.grevId === n.memberId) : null;
      return h('div', { class: 'lock-note', style: { background: n.extra.colour || '#F7D046' } }, `📌 ${n.title}`, from ? h('span', { class: 'lock-note-from' }, ` — ${from.name}`) : '');
    }));
    paintMembers();
  };

  /** Messages left for someone, shown once they've unlocked. @param {any} member */
  const showMessages = (member) => {
    const mine = forMember(member.grevId);
    if (!mine.length) return;
    const layer = h('div', { class: 'assistant-layer centre' });
    layer.append(h('div', { class: 'sheet messages-sheet' },
      h('h2', null, `💌 ${mine.length === 1 ? 'A message' : `${mine.length} messages`} for you, ${member.name}`),
      ...mine.map((n) => {
        const from = n.memberId ? status.members.find((m) => m.grevId === n.memberId) : null;
        return h('div', { class: 'message-note', style: { background: n.extra.colour || '#F7D046' } }, h('div', { class: 'note-text' }, n.title), from ? h('div', { class: 'note-meta' }, `— ${from.name}`) : '');
      }),
      h('div', { class: 'row actions' }, h('button', { class: 'primary', onClick: async () => {
        layer.remove();
        await Promise.all(mine.map((n) => api.completeRecord(n.id).catch(() => null)));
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
    if (await askPin(member, `Hi ${member.name}`, check)) enter(member, session);
  };

  // Standby: the family's photos and videos behind the clock, by day only. From Photos and Videos on this screen
  // and from Immich (Settings → Photos). Photos stay up for the chosen time; videos play to the end, muted.
  const frame = h('div', { class: 'photo-frame' });
  /** @type {import('./photos.js').MediaItem[]} */
  let media = [];
  let mediaIndex = 0;
  let seconds = 30;
  let frameTimer = 0;
  const nextMedia = () => {
    clearTimeout(frameTimer);
    if (!media.length || screen.classList.contains('night')) {
      frame.replaceChildren(); screen.classList.remove('photos');
      frameTimer = setTimeout(nextMedia, 60 * 1000);
      return;
    }
    const item = media[mediaIndex++ % media.length];
    const show = (/** @type {HTMLElement} */ el) => {
      frame.append(el);
      requestAnimationFrame(() => el.classList.add('show'));
      screen.classList.add('photos');
      const old = [...frame.children].slice(0, -1);
      setTimeout(() => old.forEach((o) => o.remove()), 2000);
    };
    if (item.kind === 'video') {
      const video = /** @type {HTMLVideoElement} */ (h('video', { src: mediaSrc(item), muted: true, autoplay: true, playsinline: true }));
      video.muted = true;
      video.addEventListener('playing', () => show(video), { once: true });
      video.addEventListener('ended', nextMedia, { once: true });
      video.addEventListener('error', nextMedia, { once: true });
      frameTimer = setTimeout(nextMedia, 3 * 60 * 1000); // a very long video: move on after three minutes
    } else {
      const img = /** @type {HTMLImageElement} */ (h('img', { src: mediaSrc(item), alt: '' }));
      img.addEventListener('load', () => show(img), { once: true });
      frameTimer = setTimeout(nextMedia, seconds * 1000);
    }
  };
  if (!status.appearance || status.appearance.photoFrame) {
    api.standby().then((/** @type {{ items: import('./photos.js').MediaItem[], settings: { seconds: number, shuffle: boolean } }} */ s) => {
      media = s.items || [];
      seconds = s.settings.seconds || 30;
      if (s.settings.shuffle) media.sort(() => Math.random() - 0.5);
      nextMedia();
    }).catch(() => {});
  }

  tick();
  loadWeather();
  loadUpcoming();
  paintMembers();
  loadNotes();
  const clock = setInterval(tick, 1000);
  const weatherTimer = setInterval(() => { loadWeather(); loadUpcoming(); loadNotes(); }, 5 * 60 * 1000);

  screen.append(
    h('div', { class: 'muted', style: { fontSize: '24px' } }, status.household || 'Grev Home'),
    h('div', null, time, date, h('div', { style: { height: '18px' } }), weather, upcoming, notesRow),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '20px', alignItems: 'center' } },
      membersRow,
      h('div', { class: 'hint' }, 'Tap your picture to unlock')));
  root.append(screen);
  screen.append(frame);

  return () => {
    clearTimeout(frameTimer);
    frame.replaceChildren();
    clearInterval(clock);
    clearInterval(weatherTimer);
    if (dayBrightness !== null) api.setBrightness(dayBrightness).catch(() => {});
  };
}
