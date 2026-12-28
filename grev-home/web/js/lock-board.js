// @ts-check
// What the lock screen can show instead of the clock and photos: the family's next days, or the smart home. Looked at again every few
// minutes (the smart home every half a minute).
import { api } from './api.js';
import { h, toast, dateText } from './ui.js';
import { state } from './main.js';
import { startOfDay, addDays, dayKey, eventStart, eventEnd, eventColour, timeLabel, loadEvents } from './cal.js';
import { ICONS } from './views/smarthome.js';

/** @type {[string, string, string][]} */
export const BOARDS = [['', '🖼️', 'Clock and photos'], ['calendar', '📅', 'Calendar'], ['home', '💡', 'Smart home']];
const DAYS = 5;

/** @param {string} kind @returns {{ el: HTMLElement, stop: () => void }} */
export function lockBoard(kind) {
  const el = h('div', { class: `lock-board ${kind}` });
  const load = kind === 'home' ? () => home(el, load) : () => calendar(el);
  load();
  const timer = setInterval(load, kind === 'home' ? 30 * 1000 : 5 * 60 * 1000);
  return { el, stop: () => clearInterval(timer) };
}

/** The next days side by side. @param {HTMLElement} el */
async function calendar(el) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const first = startOfDay(new Date());
  try {
    const [events, meals] = await Promise.all([loadEvents(first, addDays(first, DAYS)), api.meals(dayKey(first), DAYS).catch(() => [])]);
    el.replaceChildren(...Array.from({ length: DAYS }, (_, i) => {
      const day = addDays(first, i);
      const here = events.filter((e) => !e.shift && eventStart(e) < addDays(day, 1) && eventEnd(e) > day && (i > 0 || e.allDay || eventEnd(e).getTime() > Date.now()));
      const work = events.filter((e) => e.shift && !e.was && eventStart(e) < addDays(day, 1) && eventEnd(e) > day);
      const dinner = meals.find((/** @type {any} */ m) => m.day === dayKey(day) && m.slot === 'dinner');
      const line = (/** @type {any} */ e) => h('div', { class: 'lock-event', style: { borderColor: eventColour(e, status.members) } }, e.allDay ? '' : h('small', null, timeLabel(e, status.timeFormat, day)), e.title);
      return h('div', { class: 'lock-day' }, h('b', null, i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : dateText(day, { weekday: 'long' })), h('small', null, dateText(day, { day: 'numeric', month: 'short' })),
        ...here.slice(0, 5).map(line), here.length > 5 ? h('small', null, `+${here.length - 5} more`) : '',
        ...work.slice(0, 3).map((e) => h('small', { class: 'lock-work' }, `${e.title} · ${timeLabel(e, status.timeFormat, day)}`)),
        here.length || work.length ? '' : h('small', null, 'Nothing on'),
        dinner ? h('div', { class: 'lock-dinner' }, `🍽️ ${dinner.text}`) : '');
    }));
  } catch { /* the next look */ }
}

/** What's safe to tap without signing in: never a lock, a door or the heating. */
const TAPS = ['light', 'switch', 'fan', 'scene', 'input_boolean', 'media_player'];

/** The favourite devices. @param {HTMLElement} el @param {() => void} again */
async function home(el, again) {
  try {
    const { devices, error } = await api.smartHomeDevices();
    const favourites = devices.filter((/** @type {any} */ d) => d.favourite);
    const shown = (favourites.length ? favourites : devices.filter((/** @type {any} */ d) => ['light', 'switch', 'climate'].includes(d.domain))).slice(0, 15);
    if (error || !shown.length) { el.replaceChildren(h('p', null, error ? 'The smart home isn’t connected yet.' : 'Choose some favourites on the Smart home page to see them here.')); return; }
    el.replaceChildren(...shown.map((/** @type {any} */ d) => {
      const on = ['on', 'open', 'playing', 'heat', 'cool', 'auto', 'unlocked'].includes(d.state);
      const action = d.domain === 'scene' ? 'turn_on' : d.domain === 'media_player' ? 'media_play_pause' : d.actions.includes('toggle') ? 'toggle' : '';
      const taps = TAPS.includes(d.domain) && action;
      const says = d.temperature !== null && d.temperature !== undefined ? `${Math.round(d.temperature * 10) / 10}°` : d.domain === 'scene' ? 'Tap to run' : `${d.state.charAt(0).toUpperCase()}${d.state.slice(1).replace(/_/g, ' ')}${d.unit ? ` ${d.unit}` : ''}`;
      return h(taps ? 'button' : 'div', { class: on ? 'lock-device on' : 'lock-device',
        'data-motion': d.domain === 'fan' ? 'spin' : d.domain === 'light' || d.state === 'playing' ? 'beat' : null, onClick: taps ? async () => {
        try { await api.smartHomeAction(d.entityId, action, null, null); setTimeout(again, 800); } catch (e) { toast(/** @type {Error} */ (e).message); }
      } : undefined }, h('span', null, ICONS[d.domain] || '🏠'), h('b', null, d.name), h('small', null, says));
    }));
  } catch { /* the next look */ }
}
