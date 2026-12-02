// @ts-check
// Built-in front page tiles. Each returns { el, stop } so timers end when the page changes.
import { api } from './api.js';
import { h, formatTime } from './ui.js';

/** @param {string} format */
export function clockTile(format) {
  const time = h('div', { class: 'big' });
  const seconds = h('div', { class: 'small' });
  const tick = () => {
    const now = new Date();
    time.textContent = formatTime(now, format);
    seconds.textContent = now.toLocaleTimeString('en-GB', { second: '2-digit' }) + ' seconds';
  };
  tick();
  const timer = setInterval(tick, 1000);
  return { el: h('div', { class: 'tile wide' }, h('div', { class: 'label' }, 'Time'), time, seconds), stop: () => clearInterval(timer) };
}

export function dateTile() {
  const day = h('div', { class: 'medium' });
  const date = h('div', { class: 'big' });
  const month = h('div', { class: 'small' });
  const paint = () => {
    const now = new Date();
    day.textContent = now.toLocaleDateString('en-GB', { weekday: 'long' });
    date.textContent = String(now.getDate());
    month.textContent = now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  };
  paint();
  const timer = setInterval(paint, 60 * 1000);
  return { el: h('div', { class: 'tile' }, h('div', { class: 'label' }, 'Today'), day, date, month), stop: () => clearInterval(timer) };
}

export function weatherTile() {
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', flex: '1' } }, h('div', { class: 'small' }, 'Loading weather…'));
  const load = async () => {
    try {
      const report = await api.weather();
      if (!report) {
        body.replaceChildren(h('div', { class: 'medium' }, 'No location set'), h('div', { class: 'small' }, 'Choose your town in Settings → Location.'));
        return;
      }
      body.replaceChildren(
        h('div', { class: 'row', style: { gap: '14px' } },
          h('span', { class: 'icon' }, report.now.icon),
          h('span', { class: 'big' }, `${Math.round(report.now.temperature)}°`),
          h('div', null, h('div', { class: 'medium' }, report.now.summary),
            h('div', { class: 'small' }, `Feels ${Math.round(report.now.feelsLike)}° · ${report.place.split(',')[0]}${report.stale ? ' · offline' : ''}`))),
        h('div', { class: 'forecast' }, ...report.days.slice(0, 4).map((/** @type {any} */ d) =>
          h('div', null, new Date(d.date).toLocaleDateString('en-GB', { weekday: 'short' }), h('b', null, d.icon), `${Math.round(d.max)}° / ${Math.round(d.min)}°`))));
    } catch (e) {
      body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message));
    }
  };
  load();
  const timer = setInterval(load, 10 * 60 * 1000);
  return { el: h('div', { class: 'tile wide' }, h('div', { class: 'label' }, 'Weather'), body), stop: () => clearInterval(timer) };
}

/**
 * @param {string} icon @param {string} title @param {string} subtitle
 * @param {(() => void) | null} open - null for apps that are not built yet
 */
export function launchTile(icon, title, subtitle, open) {
  return {
    el: h('button', { class: open ? 'tile launch' : 'tile launch soon', onClick: open || undefined, disabled: !open },
      h('span', { class: 'icon' }, icon), h('div', { class: 'medium' }, title), h('div', { class: 'small' }, subtitle)),
  };
}
