// @ts-check
// Built-in front page tiles. Each returns { el, stop } so timers end when the page changes.
import { api } from './api.js';
import { h, formatTime, dateText } from './ui.js';
import { startOfDay, addDays, sameDay, eventStart, eventEnd, eventColour, timeLabel, loadEvents, dayKey } from './cal.js';
import { sky } from './sky.js';

/** @param {string} tag @param {Record<string, any>} attrs */
function svg(tag, attrs, /** @type {Node[]} */ ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  el.append(...children);
  return el;
}

/** @param {Date} now */
function analogueClock(now) {
  const minute = now.getMinutes() + now.getSeconds() / 60;
  const hand = (/** @type {number} */ turn, /** @type {number} */ length, /** @type {number} */ width, colour = 'currentColor') =>
    svg('line', { x1: 50, y1: 50, x2: 50, y2: 50 - length, stroke: colour, 'stroke-width': width, 'stroke-linecap': 'round', transform: `rotate(${turn * 360} 50 50)` });
  return svg('svg', { viewBox: '0 0 100 100', class: 'analogue' },
    svg('circle', { cx: 50, cy: 50, r: 48, class: 'dial' }),
    ...Array.from({ length: 12 }, (_, i) => svg('line', { x1: 50, y1: 6, x2: 50, y2: i % 3 ? 10 : 14, stroke: 'currentColor', 'stroke-width': i % 3 ? 1.5 : 3, transform: `rotate(${i * 30} 50 50)` })),
    hand((now.getHours() % 12 + minute / 60) / 12, 24, 5), hand(minute / 60, 36, 3.5), hand(now.getSeconds() / 60, 40, 1.2, 'var(--accent)'),
    svg('circle', { cx: 50, cy: 50, r: 3, fill: 'var(--accent)' }));
}

/** How a clock tile can look. @type {[string, string, [string, string][]][]} */
const CLOCK_STYLES = [
  ['face', 'Clock', [['digital', '🔢 Digital'], ['analogue', '🕒 Analogue']]],
  ['back', 'Background', [['sky', '🌅 Sky'], ['plain', '⬛ Plain']]],
  ['sun', 'Sunrise and sunset', [['on', 'Show'], ['off', 'Hide']]],
];
/** The time, with the sun or moon crossing the sky behind it. Tap to change how it looks.
 * @param {string} format @param {string} owner whose clock it is, as each person has their own style */
export function clockTile(format, owner) {
  const key = `clock-${owner}`;
  let style = { face: 'digital', back: 'sky', sun: 'on' };
  try { style = { ...style, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch { /* the usual look */ }
  /** @type {any} */
  let report = null;
  const scene = sky();
  const part = h('div', { class: 'label' });
  const time = h('div', { class: 'big' });
  const date = h('div', { class: 'medium' });
  const sun = h('div', { class: 'sun-times' });
  const at = (/** @type {string} */ t) => formatTime(new Date(t), format);
  const tick = () => {
    const now = new Date();
    const hour = now.getHours();
    part.textContent = hour < 5 || hour >= 21 ? 'Night' : hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening';
    time.replaceChildren(style.face === 'analogue' ? analogueClock(now) : formatTime(now, format));
    date.textContent = dateText(now, { weekday: 'long', day: 'numeric', month: 'long' });
  };
  const paint = () => {
    el.classList.toggle('with-sky', style.back === 'sky');
    const today = report && report.days[0];
    const times = style.sun === 'on' && today && today.sunrise && today.sunset;
    sun.replaceChildren(...(times ? [h('span', null, `🌅 ${at(today.sunrise)}`), h('span', null, `${at(today.sunset)} 🌇`)] : []));
    scene.paint(report, false);
    tick();
  };
  const load = async () => {
    report = await api.weather().catch(() => report);
    paint();
  };
  const choose = () => {
    const layer = h('div', { class: 'assistant-layer centre' });
    const options = h('div', { class: 'clock-options' });
    const draw = () => options.replaceChildren(...CLOCK_STYLES.map(([what, name, choices]) => h('div', null, h('p', { class: 'muted' }, name),
      h('div', { class: 'choices' }, ...choices.map(([value, label]) => h('button', { class: /** @type {any} */ (style)[what] === value ? 'choice on' : 'choice', onClick: () => {
        style = { ...style, [what]: value };
        localStorage.setItem(key, JSON.stringify(style));
        draw();
        paint();
      } }, label))))));
    draw();
    layer.append(h('div', { class: 'sheet meal-sheet' }, h('h2', null, 'Clock'), options,
      h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: () => layer.remove() }, 'Done'))));
    document.body.append(layer);
  };
  const el = h('button', { class: 'tile wide clock-tile', onClick: choose }, scene.el, part, time, date, sun);
  paint();
  load();
  const timers = [setInterval(tick, 1000), setInterval(() => scene.paint(report, false), 60 * 1000), setInterval(load, 10 * 60 * 1000)];
  return { el, stop: () => timers.forEach(clearInterval) };
}

/** @param {() => void} [open] */
export function weatherTile(open) {
  const scene = sky();
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', flex: '1' } }, h('div', { class: 'small' }, 'Loading weather…'));
  /** @type {any} */
  let latest = null;
  const load = async () => {
    try {
      const report = latest = await api.weather();
      el.classList.toggle('with-sky', !!report);
      if (report) scene.paint(report, true);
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
  const el = h(open ? 'button' : 'div', { class: 'tile wide', onClick: open }, scene.el, h('div', { class: 'label' }, 'Weather'), body);
  load();
  const timers = [setInterval(() => latest && scene.paint(latest, true), 60 * 1000), setInterval(load, 10 * 60 * 1000)];
  return { el, stop: () => timers.forEach(clearInterval) };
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

/** The newest notes on the message board. @param {() => void} open */
export function notesTile(open) {
  const body = h('div', { class: 'agenda-tile' });
  const load = async () => {
    try {
      const { records } = await api.records('note');
      const today = dayKey(new Date());
      const notes = records.map((/** @type {any} */ x) => x.record).filter((/** @type {any} */ n) => !n.date || n.date >= today).slice(0, 3);
      body.replaceChildren(...(notes.length
        ? notes.map((/** @type {any} */ n) => h('div', { class: 'mini-note', style: { borderColor: n.extra.colour || '#F7D046' } }, `${n.pinned ? '📌 ' : ''}${n.title}`))
        : [h('div', { class: 'medium' }, 'No notes'), h('div', { class: 'small' }, 'Tap to leave one for the family.')]));
    } catch (e) { body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  load();
  const timer = setInterval(load, 2 * 60 * 1000);
  return { el: h('button', { class: 'tile', onClick: open }, h('div', { class: 'label' }, 'Message board'), body), stop: () => clearInterval(timer) };
}

/** Birthdays and countdowns, plants to water and parcels due this week. @param {() => void} open */
export function weekTile(open) {
  const body = h('div', { class: 'agenda-tile' });
  const load = async () => {
    try {
      const items = await api.comingUp(14);
      /** @param {any} x */
      const line = (x) => {
        const r = x.record;
        const when = x.days === 0 ? 'Today' : x.days === 1 ? 'Tomorrow' : x.days < 0 ? 'Overdue' : `${x.days} days`;
        const what = r.kind === 'plant' ? `💧 Water the ${r.title.toLowerCase()}` : r.kind === 'parcel' ? `📦 ${r.title}` : r.kind === 'bill' ? `💷 ${r.title}` : `${r.extra.emoji || '🎉'} ${r.title}`;
        return h('div', { class: 'agenda-line' }, h('span', { class: 'when' }, when), h('span', { class: 'what' }, what));
      };
      body.replaceChildren(...(items.length ? items.slice(0, 4).map(line)
        : [h('div', { class: 'medium' }, 'Nothing due'), h('div', { class: 'small' }, 'Birthdays, plants and parcels show here.')]));
    } catch (e) { body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  load();
  const timer = setInterval(load, 10 * 60 * 1000);
  return { el: h('button', { class: 'tile wide', onClick: open }, h('div', { class: 'label' }, 'Next two weeks'), body), stop: () => clearInterval(timer) };
}
