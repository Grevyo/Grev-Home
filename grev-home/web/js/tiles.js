// @ts-check
// Built-in front page tiles. Each returns { el, stop } so timers end when the page changes.
import { api } from './api.js';
import { h, formatTime, dateText } from './ui.js';
import { startOfDay, addDays, sameDay, eventStart, eventEnd, eventColour, timeLabel, loadEvents, dayKey } from './cal.js';
import { sky } from './sky.js';
import { state } from './main.js';
import { PERIODS, earns, leaderboard, nameOfChore, ownersOf, peopleFor, tickChore } from './chores.js';

/** @param {string} tag @param {Record<string, any>} attrs */
function svg(tag, attrs, /** @type {Node[]} */ ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  el.append(...children);
  return el;
}

/** @param {Date} now @param {boolean} seconds */
function analogueClock(now, seconds) {
  const minute = now.getMinutes() + now.getSeconds() / 60;
  const hand = (/** @type {number} */ turn, /** @type {number} */ length, /** @type {number} */ width, colour = 'currentColor') =>
    svg('line', { x1: 50, y1: 50, x2: 50, y2: 50 - length, stroke: colour, 'stroke-width': width, 'stroke-linecap': 'round', transform: `rotate(${turn * 360} 50 50)` });
  return svg('svg', { viewBox: '0 0 100 100', class: 'analogue' },
    svg('circle', { cx: 50, cy: 50, r: 48, class: 'dial' }),
    ...Array.from({ length: 12 }, (_, i) => svg('line', { x1: 50, y1: 6, x2: 50, y2: i % 3 ? 10 : 14, stroke: 'currentColor', 'stroke-width': i % 3 ? 1.5 : 3, transform: `rotate(${i * 30} 50 50)` })),
    hand((now.getHours() % 12 + minute / 60) / 12, 24, 5), hand(minute / 60, 36, 3.5), ...(seconds ? [hand(now.getSeconds() / 60, 40, 1.2, 'var(--accent)')] : []),
    svg('circle', { cx: 50, cy: 50, r: 3, fill: 'var(--accent)' }));
}

const HOURS = ['Twelve', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven'];
const PAST = ['', 'Five past', 'Ten past', 'Quarter past', 'Twenty past', 'Twenty-five past', 'Half past', 'Twenty-five to', 'Twenty to', 'Quarter to', 'Ten to', 'Five to'];
/** "Quarter past nine", to the nearest five minutes. @param {Date} now */
function inWords(now) {
  const fives = Math.round(now.getMinutes() / 5);
  const hour = HOURS[(now.getHours() + (fives > 6 ? 1 : 0)) % 12];
  return fives % 12 ? `${PAST[fives]} ${hour.toLowerCase()}` : `${hour} o’clock`;
}

/** @typedef {import('./tile-look.js').Choice} Choice */
/** A tile's own choices: what's chosen, and drawing it again when that changes. @param {() => void} draw */
function ownLook(draw) {
  const own = {
    /** @type {Record<string, string>} */
    look: {},
    /** @param {Record<string, string>} next */
    restyle(next) {
      const changed = JSON.stringify(next) !== JSON.stringify(own.look);
      own.look = { ...next };
      if (changed) draw();
    },
  };
  return own;
}

/** @type {Choice[]} */
const CLOCK_SHOWN = [
  ['face', 'Clock', [['', 'Digital'], ['cards', 'Cards'], ['analogue', 'Hands'], ['words', 'Words']]],
  ['seconds', 'Seconds', [['', 'Hide'], ['on', 'Show']]],
  ['date', 'Date', [['', 'Friday 4 December'], ['short', 'Fri 4 Dec'], ['off', 'Hide']]],
  ['part', 'Time of day', [['', 'Show'], ['off', 'Hide']]],
  ['sun', 'Sunrise and sunset', [['', 'Show'], ['off', 'Hide']]],
  ['sky', 'Sky', [['', 'Show'], ['off', 'Hide']]],
];
/** The time, with the sun or moon crossing the sky behind it. @param {string} format */
export function clockTile(format) {
  /** @type {any} */
  let report = null;
  const scene = sky();
  const part = h('div', { class: 'label' });
  const time = h('div', { class: 'big' });
  const date = h('div', { class: 'medium' });
  const sun = h('div', { class: 'sun-times' });
  const tick = () => {
    const now = new Date();
    const hour = now.getHours();
    part.textContent = own.look.part ? '' : hour < 5 || hour >= 21 ? 'Night' : hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening';
    const seconds = !!own.look.seconds;
    const text = formatTime(now, format).replace(/:\d\d/, (m) => (seconds ? `${m}:${String(now.getSeconds()).padStart(2, '0')}` : m));
    time.replaceChildren(...(own.look.face === 'analogue' ? [analogueClock(now, seconds)] : own.look.face === 'words' ? [inWords(now)]
      : own.look.face === 'cards' ? [...text].map((c) => (/\d/.test(c) ? h('span', { class: 'card-digit' }, c) : c)) : [text]));
    // How wide the time is, so it fills the tile.
    time.style.setProperty('--letters', String(own.look.face === 'words' ? 12 : text.length * (own.look.face === 'cards' ? 1.35 : 1)));
    date.textContent = own.look.date === 'off' ? '' : dateText(now, own.look.date === 'short' ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long' });
  };
  const paint = () => {
    el.classList.toggle('with-sky', !own.look.sky);
    el.dataset.face = own.look.face || '';
    const ends = own.look.sun ? null : scene.ends(report);
    sun.replaceChildren(...(ends ? ends.map(([name, at]) => h('span', null, name, h('b', null, formatTime(new Date(at), format)))) : []));
    scene.path(!!ends);
    scene.paint(report, false);
    tick();
  };
  const load = async () => {
    report = await api.weather().catch(() => report);
    paint();
  };
  const own = ownLook(() => paint());
  const el = h('div', { class: 'tile wide clock-tile' }, scene.el, part, time, date, sun);
  paint();
  load();
  const timers = [setInterval(tick, 1000), setInterval(paint, 60 * 1000), setInterval(load, 10 * 60 * 1000)];
  return { el, stop: () => timers.forEach(clearInterval), choices: CLOCK_SHOWN, restyle: own.restyle };
}

/** @type {Choice[]} */
const WEATHER_SHOWN = [
  ['show', 'Show', [['', 'Everything'], ['now', 'Just now'], ['days', 'Just the days ahead']]],
  ['sky', 'Sky', [['', 'Show'], ['off', 'Hide']]],
];
/** @param {() => void} [open] */
export function weatherTile(open) {
  const scene = sky();
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', flex: '1' } }, h('div', { class: 'small' }, 'Loading weather…'));
  /** @type {any} */
  let latest = null;
  const draw = () => {
    const report = latest;
    el.classList.toggle('with-sky', !!report && !own.look.sky);
    if (!report) {
      body.replaceChildren(h('div', { class: 'medium' }, 'No location set'), h('div', { class: 'small' }, 'Choose your town in Settings → Location.'));
      return;
    }
    scene.paint(report, true);
    body.replaceChildren(
      own.look.show === 'days' ? '' : h('div', { class: 'row', style: { gap: '14px' } },
        h('span', { class: 'icon' }, report.now.icon),
        h('span', { class: 'big' }, `${Math.round(report.now.temperature)}°`),
        h('div', null, h('div', { class: 'medium' }, report.now.summary),
          h('div', { class: 'small' }, `Feels ${Math.round(report.now.feelsLike)}° · ${report.place.split(',')[0]}${report.stale ? ' · offline' : ''}`))),
      own.look.show === 'now' ? '' : h('div', { class: 'forecast' }, ...report.days.slice(0, 4).map((/** @type {any} */ d) =>
        h('div', null, new Date(d.date).toLocaleDateString('en-GB', { weekday: 'short' }), h('b', null, d.icon), `${Math.round(d.max)}° / ${Math.round(d.min)}°`))));
  };
  const own = ownLook(() => { if (latest) draw(); });
  const load = async () => {
    try {
      latest = await api.weather();
      draw();
    } catch (e) {
      body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message));
    }
  };
  const el = h(open ? 'button' : 'div', { class: 'tile wide', onClick: open }, scene.el, h('div', { class: 'label' }, 'Weather'), body);
  load();
  const timers = [setInterval(() => latest && scene.paint(latest, true), 60 * 1000), setInterval(load, 10 * 60 * 1000)];
  return { el, stop: () => timers.forEach(clearInterval), choices: WEATHER_SHOWN, restyle: own.restyle };
}

/** @type {Choice[]} */
const AGENDA_SHOWN = [['days', 'Show', [['', 'Today and tomorrow'], ['1', 'Just today'], ['3', 'Three days'], ['7', 'A week']]]];
/**
 * "Coming up": what is left today and what is on tomorrow. Tap to open the calendar.
 * @param {import('./cal.js').CalMember[]} members @param {string} format @param {() => void} open
 */
export function agendaTile(members, format, open) {
  const body = h('div', { class: 'agenda-tile' }, h('div', { class: 'small' }, 'Loading…'));
  const load = async () => {
    const today = startOfDay(new Date());
    const days = Number(own.look.days || 2);
    try {
      const now = Date.now();
      const events = (await loadEvents(today, addDays(today, days))).filter((e) => eventEnd(e).getTime() > now || e.allDay);
      /** @param {Date} day @param {string} label */
      const group = (day, label) => {
        const list = events.filter((e) => sameDay(eventStart(e), day) || (eventStart(e) < day && eventEnd(e) > day)).slice(0, 4);
        return list.length ? [h('div', { class: 'label' }, label), ...list.map((e) => h('div', { class: 'agenda-line' },
          h('span', { class: 'dot', style: { background: eventColour(e, members) } }),
          h('span', { class: 'when' }, timeLabel(e, format, day)), h('span', { class: 'what' }, e.title)))] : [];
      };
      const lines = Array.from({ length: days }, (_, i) => addDays(today, i)).flatMap((day, i) =>
        group(day, ['Today', 'Tomorrow'][i] || day.toLocaleDateString('en-GB', { weekday: 'long' })));
      body.replaceChildren(...(lines.length ? lines : [h('div', { class: 'medium' }, 'Nothing coming up'), h('div', { class: 'small' }, 'Tap to add something to the family calendar.')]));
    } catch (e) {
      body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message));
    }
  };
  const own = ownLook(load);
  load();
  const timer = setInterval(load, 5 * 60 * 1000);
  return { el: h('button', { class: 'tile wide', onClick: open }, h('div', { class: 'label' }, 'Coming up'), body), stop: () => clearInterval(timer), choices: AGENDA_SHOWN, restyle: own.restyle };
}

/** How the chores tile can show them. @type {Choice[]} */
const CHORES_SHOWN = [
  ['show', 'Show', [['', 'Who has what left'], ['list', 'A list to tick off'], ['mine', 'A list of mine'], ['leaders', 'Leaderboard'], ['both', 'List and leaderboard']]],
  ['period', 'Leaderboard for', [['', 'This week'], ['day', 'Today'], ['month', 'This month'], ['year', 'This year'], ['all', 'All time']]],
];
/**
 * Today's chores and who has earned the most points. Tap to open the chores page.
 * @param {import('./cal.js').CalMember[]} members @param {() => void} open
 */
export function choresTile(members, open) {
  const body = h('div', { class: 'agenda-tile' }, h('div', { class: 'small' }, 'Loading…'));
  const label = h('div', { class: 'label' }, 'Chores');
  let asked = 0;
  const people = [...members.map((m) => ({ id: /** @type {string | null} */ (m.grevId), name: m.name, colour: m.colour })), { id: null, name: 'Anyone', colour: '#7b8bc4' }];
  /** @param {import('./chores.js').Chore[]} chores @param {string} day */
  const list = (chores, day) => h('div', { class: 'tile-chores' }, ...[...chores].sort((a, b) => Number(a.done) - Number(b.done)).map((c) => h('div', { class: c.done ? 'tile-chore done' : 'tile-chore',
    onClick: async (/** @type {Event} */ e) => { e.stopPropagation(); if (await tickChore(c, day)) load(); } },
    h('span', { class: 'tick' }, c.done ? '✓' : ''), h('span', { class: 'what' }, nameOfChore(c)),
    ...ownersOf(c).map((id) => h('span', { class: 'dot', style: { background: (people.find((p) => p.id === id) || people[people.length - 1]).colour } })), h('span', { class: 'points' }, earns(c)))));
  const load = async () => {
    const turn = ++asked;
    const day = dayKey(new Date());
    const show = own.look.show || '';
    const period = own.look.period || 'week';
    const withList = show !== 'leaders';
    try {
      /** @type {[import('./chores.js').Chore[], HTMLElement | string]} */
      const [all, board] = await Promise.all([withList ? api.chores(day) : [], show === 'leaders' || show === 'both' ? leaderboard(period, new Date()) : '']);
      if (turn !== asked) return;
      const me = state.member;
      const chores = show === 'mine' && me ? all.filter((c) => ownersOf(c).includes(me.grevId) || (ownersOf(c).includes(null) && peopleFor(c.for).some((m) => m.grevId === me.grevId))) : all;
      const left = chores.filter((c) => !c.done && !c.anytime);
      label.textContent = show === 'leaders' ? `🏆 ${(PERIODS.find(([id]) => id === period) || PERIODS[1])[1]}` : 'Chores';
      const none = withList && !chores.length;
      body.replaceChildren(...[
        none ? h('div', { class: 'medium' }, 'No chores today') : withList ? h('div', { class: 'medium' }, left.length ? `${left.length} left to do` : 'All done! 🎉') : '',
        none ? h('div', { class: 'small' }, 'Tap to set some up.') : show && withList ? list(chores, day) : '',
        ...(show ? [] : people.map((p) => ({ p, n: left.filter((c) => ownersOf(c).includes(p.id)).length })).filter((x) => x.n)
          .map(({ p, n }) => h('div', { class: 'agenda-line' }, h('span', { class: 'dot', style: { background: p.colour } }), h('span', { class: 'what' }, `${p.name}: ${n}`)))),
        board]);
    } catch (e) { body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  const own = ownLook(load);
  load();
  const timer = setInterval(load, 60 * 1000);
  return {
    el: h('div', { class: 'tile chores-tile', role: 'button', onClick: open }, label, body), stop: () => clearInterval(timer), choices: CHORES_SHOWN,
    restyle: own.restyle,
  };
}

/** @type {Choice[]} */
const DINNER_SHOWN = [['show', 'Show', [['', 'Tonight'], ['day', 'All of today’s meals'], ['days', 'The next few dinners']]]];
/** Tonight's dinner from the meal plan. @param {() => void} open */
export function dinnerTile(open) {
  const body = h('div', { class: 'agenda-tile' });
  const load = async () => {
    try {
      const { show } = own.look;
      const meals = await api.meals(dayKey(new Date()), show === 'days' ? 4 : 1);
      const listed = show ? meals.filter((/** @type {any} */ m) => show === 'day' || m.slot === 'dinner') : [];
      if (listed.length) {
        body.replaceChildren(...listed.map((/** @type {any} */ m) => h('div', { class: 'agenda-line' }, h('span', { class: 'when' },
          show === 'day' ? m.slot[0].toUpperCase() + m.slot.slice(1) : new Date(`${m.day}T12:00`).toLocaleDateString('en-GB', { weekday: 'short' })), h('span', { class: 'what' }, m.text))));
        return;
      }
      const dinner = meals.find((/** @type {any} */ m) => m.slot === 'dinner');
      body.replaceChildren(h('div', { class: 'medium' }, dinner ? dinner.text : 'Not planned'),
        h('div', { class: 'small' }, dinner ? 'Dinner tonight' : 'Tap to plan the week'));
    } catch (e) { body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  const own = ownLook(load);
  load();
  const timer = setInterval(load, 10 * 60 * 1000);
  return { el: h('button', { class: 'tile', onClick: open }, h('div', { class: 'label' }, 'Dinner'), body), stop: () => clearInterval(timer), choices: DINNER_SHOWN, restyle: own.restyle };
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

/** @type {Choice[]} */
const NOTES_SHOWN = [['count', 'How many notes', [['', 'Three'], ['1', 'Just the newest'], ['6', 'Six']]]];
/** The newest notes on the message board. @param {() => void} open */
export function notesTile(open) {
  const body = h('div', { class: 'agenda-tile' });
  const load = async () => {
    try {
      const { records } = await api.records('note');
      const today = dayKey(new Date());
      const notes = records.map((/** @type {any} */ x) => x.record).filter((/** @type {any} */ n) => !n.date || n.date >= today).slice(0, Number(own.look.count || 3));
      body.replaceChildren(...(notes.length
        ? notes.map((/** @type {any} */ n) => h('div', { class: 'mini-note', style: { borderColor: n.extra.colour || '#F7D046' } }, `${n.pinned ? '📌 ' : ''}${n.title}`))
        : [h('div', { class: 'medium' }, 'No notes'), h('div', { class: 'small' }, 'Tap to leave one for the family.')]));
    } catch (e) { body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  const own = ownLook(load);
  load();
  const timer = setInterval(load, 2 * 60 * 1000);
  return { el: h('button', { class: 'tile', onClick: open }, h('div', { class: 'label' }, 'Message board'), body), stop: () => clearInterval(timer), choices: NOTES_SHOWN, restyle: own.restyle };
}

/** @type {Choice[]} */
const WEEK_SHOWN = [['count', 'How many', [['', 'Four'], ['2', 'Two'], ['8', 'Eight']]]];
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
      body.replaceChildren(...(items.length ? items.slice(0, Number(own.look.count || 4)).map(line)
        : [h('div', { class: 'medium' }, 'Nothing due'), h('div', { class: 'small' }, 'Birthdays, plants and parcels show here.')]));
    } catch (e) { body.replaceChildren(h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  const own = ownLook(load);
  load();
  const timer = setInterval(load, 10 * 60 * 1000);
  return { el: h('button', { class: 'tile wide', onClick: open }, h('div', { class: 'label' }, 'Next two weeks'), body), stop: () => clearInterval(timer), choices: WEEK_SHOWN, restyle: own.restyle };
}
