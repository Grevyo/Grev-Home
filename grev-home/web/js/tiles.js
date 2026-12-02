// @ts-check
// Built-in front page tiles. Each returns { el, stop } so timers end when the page changes.
import { api } from './api.js';
import { h, formatTime } from './ui.js';
import { startOfDay, addDays, sameDay, eventStart, eventEnd, eventColour, timeLabel, loadEvents, dayKey } from './cal.js';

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
 * "Coming up": what is left today and what is on tomorrow. Tap to open the calendar.
 * @param {import('./cal.js').CalMember[]} members @param {string} format @param {() => void} open
 */
export function agendaTile(members, format, open) {
  const body = h('div', { class: 'agenda-tile' }, h('div', { class: 'small' }, 'Loading…'));
  const load = async () => {
    const today = startOfDay(new Date());
    try {
      const now = Date.now();
      const events = (await loadEvents(today, addDays(today, 2))).filter((e) => eventEnd(e).getTime() > now || e.allDay);
      /** @param {Date} day @param {string} label */
      const group = (day, label) => {
        const list = events.filter((e) => sameDay(eventStart(e), day) || (eventStart(e) < day && eventEnd(e) > day)).slice(0, 4);
        return list.length ? [h('div', { class: 'label' }, label), ...list.map((e) => h('div', { class: 'agenda-line' },
          h('span', { class: 'dot', style: { background: eventColour(e, members) } }),
          h('span', { class: 'when' }, timeLabel(e, format, day)), h('span', { class: 'what' }, e.title)))] : [];
      };
      const lines = [...group(today, 'Today'), ...group(addDays(today, 1), 'Tomorrow')];
      body.replaceChildren(...(lines.length ? lines : [h('div', { class: 'medium' }, 'Nothing coming up'), h('div', { class: 'small' }, 'Tap to add something to the family calendar.')]));
    } catch (e) {
      body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message));
    }
  };
  load();
  const timer = setInterval(load, 5 * 60 * 1000);
  return { el: h('button', { class: 'tile wide', onClick: open }, h('div', { class: 'label' }, 'Coming up'), body), stop: () => clearInterval(timer) };
}

/**
 * Today's chores: how many are left for each person. Tap to open the chores page.
 * @param {import('./cal.js').CalMember[]} members @param {() => void} open
 */
export function choresTile(members, open) {
  const body = h('div', { class: 'agenda-tile' }, h('div', { class: 'small' }, 'Loading…'));
  const load = async () => {
    try {
      const chores = await api.chores(dayKey(new Date()));
      if (!chores.length) { body.replaceChildren(h('div', { class: 'medium' }, 'No chores today'), h('div', { class: 'small' }, 'Tap to set some up.')); return; }
      const left = chores.filter((/** @type {any} */ c) => !c.done);
      const people = [...members.map((m) => ({ id: /** @type {string | null} */ (m.grevId), name: m.name, colour: m.colour })), { id: null, name: 'Anyone', colour: '#7b8bc4' }];
      body.replaceChildren(
        h('div', { class: 'medium' }, left.length ? `${left.length} left to do` : 'All done! 🎉'),
        ...people.map((p) => ({ p, n: left.filter((/** @type {any} */ c) => c.memberId === p.id).length })).filter((x) => x.n)
          .slice(0, 3).map(({ p, n }) => h('div', { class: 'agenda-line' }, h('span', { class: 'dot', style: { background: p.colour } }), h('span', { class: 'what' }, `${p.name}: ${n}`))));
    } catch (e) { body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  load();
  const timer = setInterval(load, 5 * 60 * 1000);
  return { el: h('button', { class: 'tile', onClick: open }, h('div', { class: 'label' }, 'Chores'), body), stop: () => clearInterval(timer) };
}

/** Tonight's dinner from the meal plan. @param {() => void} open */
export function dinnerTile(open) {
  const body = h('div', { class: 'agenda-tile' });
  const load = async () => {
    try {
      const meals = await api.meals(dayKey(new Date()), 1);
      const dinner = meals.find((/** @type {any} */ m) => m.slot === 'dinner');
      body.replaceChildren(h('div', { class: 'medium' }, dinner ? dinner.text : 'Not planned'),
        h('div', { class: 'small' }, dinner ? 'Dinner tonight' : 'Tap to plan the week'));
    } catch (e) { body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  load();
  const timer = setInterval(load, 10 * 60 * 1000);
  return { el: h('button', { class: 'tile', onClick: open }, h('div', { class: 'label' }, 'Dinner'), body), stop: () => clearInterval(timer) };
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
