// @ts-check
// The weather screen: now, the next 24 hours, the week, sunrise and sunset, UV, wind, and plain advice.
import { api } from '../api.js';
import { h, toast, formatTime } from '../ui.js';
import { state, go } from '../main.js';

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** @param {number} deg */
const compass = (deg) => COMPASS[Math.round(deg / 45) % 8];
/** @param {number} uv */
const uvWord = (uv) => (uv < 3 ? 'Low' : uv < 6 ? 'Moderate' : uv < 8 ? 'High' : 'Very high');
/** "2026-12-03T08:01" → a time in the family's clock format. @param {string | null | undefined} t */
const clock = (t) => (t ? formatTime(new Date(t), state.status ? state.status.timeFormat : '24h') : '–');

/** @param {HTMLElement} root */
export function renderWeather(root) {
  const body = h('div', { class: 'organiser-body weather-body' }, h('p', { class: 'muted' }, 'Loading weather…'));
  const load = async () => {
    try {
      const r = await api.weather();
      if (!r) { body.replaceChildren(h('p', { class: 'muted' }, 'No location set. Choose your town in Settings → Location.')); return; }
      const today = r.days[0];
      body.replaceChildren(
        h('div', { class: 'weather-now card' },
          h('span', { class: 'weather-icon' }, r.now.icon),
          h('div', null,
            h('div', { class: 'weather-temp' }, `${Math.round(r.now.temperature)}°`),
            h('div', { class: 'medium' }, r.now.summary),
            h('div', { class: 'small muted' }, `Feels like ${Math.round(r.now.feelsLike)}° · ${r.place.split(',')[0]}${r.stale ? ' · offline, last known' : ''}`)),
          h('div', { class: 'weather-facts' },
            fact('💨', 'Wind', `${Math.round(r.now.windSpeed)} mph${r.now.windDirection != null ? ` ${compass(r.now.windDirection)}` : ''}${r.now.windGusts ? `, gusts ${Math.round(r.now.windGusts)}` : ''}`),
            r.now.humidity != null ? fact('💧', 'Humidity', `${r.now.humidity}%`) : null,
            today && today.uvMax != null ? fact('🧴', 'UV today', `${uvWord(today.uvMax)} (${Math.round(today.uvMax)})`) : null,
            today && today.sunrise ? fact('🌅', 'Sunrise', clock(today.sunrise)) : null,
            today && today.sunset ? fact('🌇', 'Sunset', clock(today.sunset)) : null)),
        r.tips && r.tips.length ? h('div', { class: 'weather-tips' }, ...r.tips.map((/** @type {string} */ t) => h('div', { class: 'chip tip' }, t))) : null,
        r.hours && r.hours.length ? h('div', { class: 'card' }, h('h3', null, 'Next 24 hours'),
          h('div', { class: 'hours' }, ...r.hours.map((/** @type {any} */ x, /** @type {number} */ i) => h('div', { class: 'hour' },
            h('div', { class: 'small muted' }, i === 0 ? 'Now' : x.time.slice(11, 16)),
            h('div', { class: 'hour-icon' }, x.icon),
            h('b', null, `${Math.round(x.temperature)}°`),
            h('div', { class: x.rainChance >= 50 ? 'small rainy' : 'small muted' }, x.rainChance >= 10 ? `💧${x.rainChance}%` : ''))))) : null,
        h('div', { class: 'card' }, h('h3', null, 'The week'),
          ...r.days.map((/** @type {any} */ d, /** @type {number} */ i) => h('div', { class: 'day-row' },
            h('span', { class: 'day-name' }, i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(d.date).toLocaleDateString('en-GB', { weekday: 'long' })),
            h('span', { class: 'hour-icon' }, d.icon),
            h('span', { class: 'day-summary muted' }, d.summary),
            h('span', { class: d.rainChance >= 50 ? 'rainy' : 'muted' }, d.rainChance ? `💧 ${d.rainChance}%` : ''),
            h('span', { class: 'day-temps' }, h('b', null, `${Math.round(d.max)}°`), h('span', { class: 'muted' }, ` ${Math.round(d.min)}°`))))));
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  };
  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      h('button', { onClick: () => go('back') }, '← Back'),
      h('span', { class: 'title' }, 'Weather'),
      h('span', { class: 'spacer' })),
    body));
  load();
  const timer = setInterval(load, 10 * 60 * 1000);
  return () => clearInterval(timer);
}

/** @param {string} icon @param {string} label @param {string} value */
function fact(icon, label, value) {
  return h('div', { class: 'fact' }, h('span', { class: 'fact-icon' }, icon), h('div', null, h('div', { class: 'small muted' }, label), h('div', { class: 'fact-value' }, value)));
}
