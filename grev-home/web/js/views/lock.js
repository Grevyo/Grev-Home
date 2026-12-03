// @ts-check
// Lock screen: big clock, date, weather, what is coming up, and the family members to unlock as.
// During the night hours (Settings → Display) it dims itself and turns the backlight down, and puts it back when
// unlocked. With photos connected (Settings → Photos), the family's photos fade behind the clock by day.
import { api } from '../api.js';
import { h, avatar, openPinPad, formatTime, formatDate } from '../ui.js';
import { state, unlockAs } from '../main.js';
import { isNightTime } from '../appearance.js';
import { startOfDay, addDays, eventEnd, eventColour, timeLabel, loadEvents, dayKey } from '../cal.js';

const NIGHT_BRIGHTNESS = 8;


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
      const [events, meals] = await Promise.all([loadEvents(today, addDays(today, 1)), api.meals(dayKey(today), 1)]);
      const next = events.filter((/** @type {any} */ e) => !e.allDay && eventEnd(e).getTime() > now).slice(0, 2);
      const allDay = events.filter((/** @type {any} */ e) => e.allDay).slice(0, 1);
      const dinner = meals.find((/** @type {any} */ m) => m.slot === 'dinner');
      upcoming.replaceChildren(
        ...[...allDay, ...next].map((e) => h('span', { class: 'lock-chip' },
          h('span', { class: 'dot', style: { background: eventColour(e, status.members) } }), `${timeLabel(e, status.timeFormat, today)}  ${e.title}`)),
        dinner ? h('span', { class: 'lock-chip' }, `🍽️  ${dinner.text}`) : '');
    } catch { upcoming.replaceChildren(); }
  };
  const loadWeather = async () => {
    try {
      const report = await api.weather();
      weather.textContent = report ? `${report.now.icon}  ${Math.round(report.now.temperature)}°  ${report.now.summary}` : '';
    } catch { weather.textContent = ''; }
  };

  /** @param {any} member */
  const tryUnlock = async (member) => {
    if (!member.hasPin) { unlockAs(member); return; }
    const pin = await openPinPad({
      title: `Hi ${member.name}`,
      check: async (p) => {
        try { await api.unlock(member.grevId, p); return null; }
        catch (e) { return /** @type {Error} */ (e).message; }
      },
    });
    if (pin) unlockAs(member);
  };

  // Photo frame: a new photo every 30 seconds, by day only.
  const frame = h('div', { class: 'photo-frame' });
  /** @type {string[]} */
  let photoIds = [];
  let photoIndex = 0;
  const showPhoto = async () => {
    if (!photoIds.length || screen.classList.contains('night')) { frame.replaceChildren(); screen.classList.remove('photos'); return; }
    try {
      const url = await api.photoUrl(photoIds[photoIndex++ % photoIds.length]);
      const img = /** @type {HTMLImageElement} */ (h('img', { src: url, alt: '' }));
      img.addEventListener('load', () => {
        frame.append(img);
        requestAnimationFrame(() => img.classList.add('show'));
        screen.classList.add('photos');
        const old = [...frame.querySelectorAll('img')].slice(0, -1);
        setTimeout(() => old.forEach((o) => { URL.revokeObjectURL(/** @type {HTMLImageElement} */ (o).src); o.remove(); }), 2000);
      }, { once: true });
    } catch { /* that photo couldn't be fetched; try the next one next time */ }
  };
  let photoTimer = 0;
  if (!status.appearance || status.appearance.photoFrame) {
    api.photos().then((/** @type {{ ids: string[] }} */ p) => { photoIds = p.ids || []; showPhoto(); photoTimer = setInterval(showPhoto, 30 * 1000); }).catch(() => {});
  }

  tick();
  loadWeather();
  loadUpcoming();
  const clock = setInterval(tick, 1000);
  const weatherTimer = setInterval(() => { loadWeather(); loadUpcoming(); }, 5 * 60 * 1000);

  screen.append(
    h('div', { class: 'muted', style: { fontSize: '24px' } }, status.household || 'Grev Home'),
    h('div', null, time, date, h('div', { style: { height: '18px' } }), weather, upcoming),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '20px', alignItems: 'center' } },
      h('div', { class: 'members' },
        ...status.members.map((m) => h('button', { class: 'member', onClick: () => tryUnlock(m) }, avatar(m, true), m.name)),
        h('button', { class: 'member', onClick: () => unlockAs(null) },
          h('span', { class: 'avatar big', style: { background: 'linear-gradient(135deg,#2fc7ff,#8b5cf6)' } }, '🏠'), 'Family')),
      h('div', { class: 'hint' }, 'Tap your picture to unlock')));
  root.append(screen);
  screen.append(frame);

  return () => {
    clearInterval(photoTimer);
    frame.querySelectorAll('img').forEach((o) => URL.revokeObjectURL(/** @type {HTMLImageElement} */ (o).src));
    clearInterval(clock);
    clearInterval(weatherTimer);
    if (dayBrightness !== null) api.setBrightness(dayBrightness).catch(() => {});
  };
}
