// @ts-check
// Built-in front page tiles. Each returns { el, stop } so timers end when the page changes.
import { api, lastWeather } from './api.js';
import { h, formatTime, dateText } from './ui.js';
import { startOfDay, addDays, sameDay, eventStart, eventEnd, eventColour, timeLabel, loadEvents, dayKey } from './cal.js';
import { sky } from './sky.js';
import { state } from './main.js';
import { SCENERY_CHOICE } from './scenery.js';
import { EVERY_CHOICE, FIT_CHOICE, ORDER_CHOICE, PHOTO_SOURCES, LOCK_PHOTO_CHOICES, SWAP_CHOICE, VIDEOS_CHOICE, slides } from './slides.js';
import { LIVE, page } from './live.js';
import { openViewer } from './views/photos.js';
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

/** How the time and date can look. @type {Choice[]} */
export const CLOCK_FACES = [
  ['face', 'Clock', [['', 'Digital'], ['cards', 'Cards'], ['analogue', 'Hands'], ['words', 'Words']]],
  ['seconds', 'Seconds', [['', 'Hide'], ['on', 'Show']]],
  ['date', 'Date', [['', 'Friday 4 December'], ['short', 'Fri 4 Dec'], ['off', 'Hide']]],
];
/** Writes the time and date, if they've changed. @param {HTMLElement} time @param {HTMLElement} date @param {Record<string, string>} look @param {string} format */
export function writeClock(time, date, look, format) {
  const now = new Date();
  const seconds = !!look.seconds;
  const text = formatTime(now, format).replace(/:\d\d/, (m) => (seconds ? `${m}:${String(now.getSeconds()).padStart(2, '0')}` : m));
  const key = `${look.face} ${text}`;
  if (time.dataset.now !== key) {
    time.dataset.now = key;
    time.replaceChildren(...(look.face === 'analogue' ? [analogueClock(now, seconds)] : look.face === 'words' ? [inWords(now)]
      : look.face === 'cards' ? [...text].map((c) => (/\d/.test(c) ? h('span', { class: 'card-digit' }, c) : c)) : [text]));
    // How wide the time is, so it fills the tile.
    time.style.setProperty('--letters', String(look.face === 'words' ? 12 : text.length * (look.face === 'cards' ? 1.35 : 1)));
  }
  const day = look.date === 'off' ? '' : dateText(now, look.date === 'short' ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long' });
  if (date.textContent !== day) date.textContent = day;
}

/** @type {Choice[]} */
const CLOCK_SHOWN = [
  ...CLOCK_FACES,
  ['part', 'Time of day', [['', 'Show'], ['off', 'Hide']]],
  ['sun', 'Sunrise and sunset', [['', 'Show'], ['off', 'Hide']]],
  ['sky', 'Sky', [['', 'Show'], ['off', 'Hide']]],
  SCENERY_CHOICE,
];
/** The time, with the sun or moon crossing the sky behind it. @param {string} format */
export function clockTile(format) {
  /** @type {any} */
  let report = lastWeather;
  const scene = sky();
  const part = h('div', { class: 'label' });
  const time = h('div', { class: 'big' });
  const date = h('div', { class: 'medium' });
  const sun = h('div', { class: 'sun-times' });
  const tick = () => {
    const hour = new Date().getHours();
    const name = own.look.part ? '' : hour < 5 || hour >= 21 ? 'Night' : hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening';
    if (part.textContent !== name) part.textContent = name;
    writeClock(time, date, own.look, format);
  };
  const paint = () => {
    el.classList.toggle('with-sky', !own.look.sky);
    el.dataset.face = own.look.face || '';
    const ends = own.look.sun ? null : scene.ends(report);
    sun.replaceChildren(...(ends ? ends.map(([name, at]) => h('span', null, name, h('b', null, formatTime(new Date(at), format)))) : []));
    scene.path(!!ends);
    scene.paint(report, false, own.look.scene);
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

/**
 * Puts a tile's new contents in, unless they'd look just the same: the tiles reload every few minutes, and most of the
 * time nothing has changed, so redrawing them would only cost the screen a repaint.
 * @param {HTMLElement} body @param {...(Node | string | null | undefined | false)} children
 */
function refill(body, ...children) {
  const next = h('div', null, ...children);
  if (next.innerHTML !== body.innerHTML) body.replaceChildren(...next.childNodes);
}

/** @type {Choice[]} */
const WEATHER_SHOWN = [
  ['show', 'Show', [['', 'Everything'], ['now', 'Just now'], ['days', 'Just the days ahead']]],
  ['hours', 'The next 12 hours', [['', 'Show'], ['off', 'Hide']]],
  ['sky', 'Sky', [['', 'Show'], ['off', 'Hide']]],
  SCENERY_CHOICE,
];
/** The temperature over the next 12 hours, with any rain under it. @param {any[]} hours */
function hoursAhead(hours) {
  const next = hours.slice(0, 13);
  if (next.length < 4) return '';
  const temps = next.map((x) => x.temperature);
  const [low, high] = [Math.min(...temps), Math.max(...temps)];
  const points = next.map((x, i) => `${(i / (next.length - 1)) * 100} ${78 - ((x.temperature - low) / Math.max(2, high - low)) * 60}`);
  return h('div', { class: 'hours-ahead' },
    svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none' },
      ...next.slice(0, -1).map((x, i) => svg('rect', { x: (i / (next.length - 1)) * 100 + 0.8, width: 100 / (next.length - 1) - 1.6, y: 100 - x.rainChance * 0.7, height: x.rainChance * 0.7, class: 'rain-chance' })),
      svg('path', { d: `M${points.join('L')}L100 100L0 100z`, class: 'under' }), svg('path', { d: `M${points.join('L')}`, class: 'line' })),
    h('div', null, ...next.filter((_, i) => i % 3 === 0).map((x, i) => h('span', null, i ? x.time.slice(11, 16) : 'Now', h('b', null, `${Math.round(x.temperature)}°`)))));
}
/** @param {() => void} [open] */
export function weatherTile(open) {
  const scene = sky();
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', flex: '1' } }, h('div', { class: 'small' }, 'Loading weather…'));
  /** @type {any} */
  let latest = lastWeather;
  const draw = () => {
    const report = latest;
    el.classList.toggle('with-sky', !!report && !own.look.sky);
    if (!report) {
      refill(body, h('div', { class: 'medium' }, 'No location set'), h('div', { class: 'small' }, 'Choose your town in Settings → Location.'));
      return;
    }
    scene.paint(report, true, own.look.scene);
    refill(body, 
      own.look.show === 'days' ? '' : h('div', { class: 'row', style: { gap: '14px' } },
        h('span', { class: 'icon' }, report.now.icon),
        h('span', { class: 'big' }, `${Math.round(report.now.temperature)}°`),
        h('div', null, h('div', { class: 'medium' }, report.now.summary),
          h('div', { class: 'small' }, `Feels ${Math.round(report.now.feelsLike)}° · ${report.place.split(',')[0]}${report.stale ? ' · offline' : ''}`))),
      own.look.hours || own.look.show === 'days' ? '' : hoursAhead(report.hours || []),
      own.look.show === 'now' ? '' : h('div', { class: 'forecast' }, ...report.days.slice(0, 4).map((/** @type {any} */ d) =>
        h('div', null, new Date(d.date).toLocaleDateString('en-GB', { weekday: 'short' }), h('b', null, d.icon), `${Math.round(d.max)}° / ${Math.round(d.min)}°`))));
  };
  const own = ownLook(() => { if (latest) draw(); });
  const load = async () => {
    try {
      latest = await api.weather();
      draw();
    } catch (e) {
      refill(body, h('div', { class: 'small' }, /** @type {Error} */ (e).message));
    }
  };
  const el = h(open ? 'button' : 'div', { class: 'tile wide', onClick: open }, scene.el, h('div', { class: 'label' }, 'Weather'), body);
  if (latest) draw();
  load();
  const timers = [setInterval(() => latest && scene.paint(latest, true, own.look.scene), 60 * 1000), setInterval(load, 10 * 60 * 1000)];
  return { el, stop: () => timers.forEach(clearInterval), choices: WEATHER_SHOWN, restyle: own.restyle };
}

/** @type {Choice[]} */
const AGENDA_SHOWN = [
  ['days', 'Show', [['', 'Today and tomorrow'], ['1', 'Just today'], ['3', 'Three days'], ['7', 'A week']]],
  ['day', 'The day as a line', [['', 'Show'], ['off', 'Hide']]],
];
/** The day from 6 in the morning to midnight, with what's on and where it's up to. @param {import('./cal.js').CalEvent[]} events @param {import('./cal.js').CalMember[]} members */
function dayLine(events, members) {
  const from = startOfDay(new Date()).getTime() + 6 * 3600000;
  const at = (/** @type {number} */ time) => Math.min(100, Math.max(0, ((time - from) / (18 * 3600000)) * 100));
  const today = events.filter((e) => !e.allDay && at(eventEnd(e).getTime()) > 0 && at(eventStart(e).getTime()) < 100);
  if (!today.length) return '';
  return h('div', { class: 'day-line' }, ...today.map((e) => {
    const left = at(eventStart(e).getTime());
    return h('i', { class: e.shift ? 'shift' : '', style: { left: `${left}%`, width: `${Math.max(1.5, at(eventEnd(e).getTime()) - left)}%`, background: eventColour(e, members) } });
  }), h('b', { style: { left: `${at(Date.now())}%` } }));
}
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
      const all = await loadEvents(today, addDays(today, days));
      const events = all.filter((e) => eventEnd(e).getTime() > now || e.allDay);
      /** @param {Date} day @param {string} label */
      const group = (day, label) => {
        const list = events.filter((e) => sameDay(eventStart(e), day) || (eventStart(e) < day && eventEnd(e) > day)).slice(0, 4);
        return list.length ? [h('div', { class: 'label' }, label), ...list.map((e) => h('div', { class: 'agenda-line' },
          h('span', { class: 'dot', style: { background: eventColour(e, members) } }),
          h('span', { class: 'when' }, timeLabel(e, format, day)), h('span', { class: 'what' }, e.title)))] : [];
      };
      const lines = Array.from({ length: days }, (_, i) => addDays(today, i)).flatMap((day, i) =>
        group(day, ['Today', 'Tomorrow'][i] || day.toLocaleDateString('en-GB', { weekday: 'long' })));
      refill(body, own.look.day ? '' : dayLine(all, members), ...(lines.length ? lines : [h('div', { class: 'medium' }, 'Nothing coming up'), h('div', { class: 'small' }, 'Tap to add something to the family calendar.')]));
    } catch (e) {
      refill(body, h('div', { class: 'small' }, /** @type {Error} */ (e).message));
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
  ['ring', 'Ring of what’s done', [['', 'Show'], ['off', 'Hide']]],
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
  // The day and each chore's id are in the page too, so a list that looks the same on another day is still redrawn (its taps are for that day).
  const list = (chores, day) => h('div', { class: 'tile-chores', 'data-day': day }, ...[...chores].sort((a, b) => Number(a.done) - Number(b.done)).map((c) => h('div', { class: c.done ? 'tile-chore done' : 'tile-chore', 'data-id': c.id,
    onClick: async (/** @type {Event} */ e) => { e.stopPropagation(); if (await tickChore(c, day)) load(); } },
    h('span', { class: 'tick' }, c.done ? '✓' : ''), h('span', { class: 'what' }, nameOfChore(c)),
    ...ownersOf(c).map((id) => h('span', { class: 'dot', style: { background: (people.find((p) => p.id === id) || people[people.length - 1]).colour } })), h('span', { class: 'points' }, earns(c)))));
  /** A ring that fills as chores are done, in the colours of who they were for. @param {import('./chores.js').Chore[]} done @param {number} left */
  const doneRing = (done, left) => {
    const each = 100 / (done.length + left || 1);
    const parts = done.map((c, i) => `${(people.find((p) => p.id === ownersOf(c)[0]) || people[people.length - 1]).colour} ${i * each}% ${(i + 1) * each}%`);
    return h('span', { class: 'done-ring', style: { background: `conic-gradient(${[...parts, `rgba(130, 150, 210, 0.25) ${done.length * each}% 100%`].join(', ')})` } }, h('b', null, `${done.length}/${done.length + left}`));
  };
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
      refill(body, ...[
        none ? h('div', { class: 'medium' }, 'No chores today') : withList ? h('div', { class: 'ring-row' }, own.look.ring ? '' : doneRing(chores.filter((c) => c.done), left.length),
          h('div', { class: 'medium' }, left.length ? `${left.length} left to do` : 'All done! 🎉')) : '',
        none ? h('div', { class: 'small' }, 'Tap to set some up.') : show && withList ? list(chores, day) : '',
        ...(show ? [] : people.map((p) => ({ p, n: left.filter((c) => ownersOf(c).includes(p.id)).length })).filter((x) => x.n)
          .map(({ p, n }) => h('div', { class: 'agenda-line' }, h('span', { class: 'dot', style: { background: p.colour } }), h('span', { class: 'what' }, `${p.name}: ${n}`)))),
        board]);
    } catch (e) { refill(body, h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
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
const DINNER_SHOWN = [
  ['show', 'Show', [['', 'Tonight'], ['day', 'All of today’s meals'], ['days', 'The next few dinners']]],
  ['plate', 'Plate', [['', 'Show'], ['off', 'Hide']]],
];
/** What goes on the plate. @type {[RegExp, string][]} */
const DISHES = [[/pizza/, '🍕'], [/burger/, '🍔'], [/fish|salmon|cod|tuna|prawn/, '🐟'], [/spag|pasta|lasagne|bolog|macaroni|carbonara/, '🍝'], [/curry|korma|masala|dhal|dal/, '🍛'],
  [/taco|fajita|burrito|wrap/, '🌮'], [/noodle|ramen|stir/, '🍜'], [/sushi/, '🍣'], [/soup|stew|casserole|chilli|hotpot/, '🍲'], [/salad/, '🥗'], [/hot ?dog|sausage|bangers/, '🌭'], [/egg|omelette|fry.?up/, '🍳'],
  [/pie|quiche/, '🥧'], [/roast|chicken|turkey|nugget/, '🍗'], [/steak|beef|lamb|pork|gammon|chop/, '🥩'], [/rice|risotto|paella/, '🍚'], [/chips|takeaway/, '🍟'], [/sandwich|toastie|toast/, '🥪'], [/potato|mash/, '🥔'], [/pancake|waffle/, '🥞']];
/** @param {string} dish */
export const dishIcon = (dish) => (DISHES.find(([name]) => name.test(dish.toLowerCase())) || ['', '🍽️'])[1];
/** Dinner on a plate, steaming when it's nearly time. @param {string} dish */
const plate = (dish) => h('span', { class: new Date().getHours() >= 16 && new Date().getHours() < 20 ? 'plate hot' : 'plate' }, dishIcon(dish));
/** Tonight's dinner from the meal plan. @param {() => void} open */
export function dinnerTile(open) {
  const body = h('div', { class: 'agenda-tile' });
  const load = async () => {
    try {
      const { show } = own.look;
      const { meals } = await api.mealPlan(dayKey(new Date()), show === 'days' ? 4 : 1);
      const listed = show ? meals.filter((/** @type {any} */ m) => show === 'day' || m.slot === 'dinner') : [];
      if (listed.length) {
        refill(body, ...listed.map((/** @type {any} */ m) => h('div', { class: 'agenda-line' }, h('span', { class: 'when' },
          show === 'day' ? m.slot[0].toUpperCase() + m.slot.slice(1) : new Date(`${m.day}T12:00`).toLocaleDateString('en-GB', { weekday: 'short' })), h('span', { class: 'what' }, m.text))));
        return;
      }
      const dinner = meals.find((/** @type {any} */ m) => m.slot === 'dinner');
      const missing = dinner ? [...new Set(dinner.needs.filter((/** @type {any} */ n) => n.state === 'out' || n.state === 'short').map((/** @type {any} */ n) => n.name))] : [];
      refill(body, h('div', { class: 'ring-row' }, dinner && !own.look.plate ? plate(dinner.text) : '', h('div', null,
        h('div', { class: 'medium' }, dinner ? dinner.text : 'Not planned'), h('div', { class: 'small' }, missing.length ? `⚠️ Needs ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}` : dinner ? 'Dinner tonight' : 'Tap to plan the week'))));
    } catch (e) { refill(body, h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  const own = ownLook(load);
  load();
  const timer = setInterval(load, 10 * 60 * 1000);
  return { el: h('button', { class: 'tile', onClick: open }, h('div', { class: 'label' }, 'Dinner'), body), stop: () => clearInterval(timer), choices: DINNER_SHOWN, restyle: own.restyle };
}

/** What tiles that only open something can show. @type {Choice} */
const OPENER_SHOWN = ['show', 'Show', [['', 'Everything'], ['name', 'Icon and name'], ['icon', 'Just the icon']]];
/** @type {Choice} */
const LIVE_SHOWN = ['live', 'What’s going on', [['', 'Show'], ['off', 'Hide']]];
/** Two alternative symbols for each shortcut, kept with that tile’s layout. @type {Record<string, string[]>} */
const symbols = {
  today: ['🌄', '🗓️'], calendar: ['🗓️', '📆'], school: ['🎒', '✏️'], 'weather-page': ['☀️', '🌡️'],
  lists: ['📝', '🧺'], stock: ['📦', '🧻'], timers: ['⌛', '🔔'], videos: ['🎥', '🍳'],
  rewards: ['🏅', '⭐'], routines: ['🌙', '✅'], money: ['🪙', '💰'], votes: ['🙋', '✅'],
  hub: ['🏡', '👪'], smarthome: ['🏠', '🔌'], guests: ['🛎️', '🔑'], files: ['📁', '💾'],
  photos: ['📷', '🌄'], tv: ['🎬', '📡'], radio: ['🎙️', '🎧'], store: ['🛒', '🎁'],
};
/**
 * A tile that opens something.
 * @param {string} id @param {string} icon @param {string} title @param {string} subtitle @param {() => void} open
 */
export function launchTile(id, icon, title, subtitle, open) {
  const picture = h('span', { class: 'icon' }, icon);
  const about = h('div', { class: 'small' }, subtitle);
  const el = h('button', { class: 'tile launch', onClick: open }, picture, h('div', { class: 'medium' }, title), about);
  const [every, look] = Object.hasOwn(LIVE, id) ? LIVE[id] : [0, null];
  let shown = '';
  const draw = async () => {
    el.dataset.show = own.look.show || '';
    /** @type {import('./live.js').Live} */
    let now = {};
    if (look && !own.look.live) try { now = await look(); } catch { /* as it usually is */ }
    const key = JSON.stringify([own.look.symbol, now.icon instanceof HTMLElement ? now.icon.outerHTML : now.icon, now.text]);
    if (key === shown) return;
    shown = key;
    picture.replaceChildren(symbols[id]?.[Number(own.look.symbol || 0) - 1] || now.icon || icon);
    about.textContent = now.text || subtitle;
    el.classList.toggle('live', !!now.on);
  };
  const own = ownLook(() => { draw(); });
  draw();
  const timer = look ? setInterval(draw, every * 1000) : 0;
  /** @type {Choice[]} */
  const choices = [OPENER_SHOWN, ['symbol', title + ' symbol', [['', 'Automatic'], ...(symbols[id] || []).map((s, i) => /** @type {[string,string]} */ ([String(i + 1), s]))]]];
  if (look) choices.push(LIVE_SHOWN);
  return { el, stop: () => clearInterval(timer), choices, restyle: own.restyle };
}

/** @type {Choice[]} */
const FRAME_SHOWN = [
  ...PHOTO_SOURCES, EVERY_CHOICE, SWAP_CHOICE, ORDER_CHOICE, FIT_CHOICE, VIDEOS_CHOICE, ...LOCK_PHOTO_CHOICES,
  ['over', 'Over the photo', [['', 'Nothing'], ['time', 'Time'], ['date', 'Time and date'], ['weather', 'Time, date and weather']]],
  ['sun', 'Sun and moon', [['', 'Hide'], ['on', 'Show']]],
];
/** The family's photos, one after another. Tap to see them full screen. @param {string} format */
export function frameTile(format) {
  /** @type {any} */
  let report = lastWeather;
  const photos = slides((showing) => el.classList.toggle('showing', showing));
  const scene = sky();
  const time = h('div', { class: 'big' });
  const date = h('div', { class: 'medium' });
  const weather = h('div', { class: 'medium' });
  const tick = () => writeClock(time, date, { date: own.look.over === 'time' ? 'off' : '' }, format);
  const draw = () => {
    const { over } = own.look;
    photos.play(own.look);
    el.classList.toggle('with-time', !!over);
    el.classList.toggle('with-sun', !!own.look.sun);
    scene.path(true);
    scene.paint(report, false);
    weather.textContent = over === 'weather' && report ? `${report.now.icon} ${Math.round(report.now.temperature)}°` : '';
    tick();
  };
  const load = async () => { report = await api.weather().catch(() => report); draw(); };
  const own = ownLook(draw);
  const el = h('button', { class: 'tile photo-tile', onClick: () => { const [items, at] = photos.now(); if (items.length) openViewer(items, at); } },
    photos.el, scene.el, photos.sound, h('div', { class: 'no-photos' }, h('span', { class: 'icon' }, '🖼️'), h('div', { class: 'medium' }, 'Photo frame'), h('div', { class: 'small' }, 'Hold to choose photos')),
    h('div', { class: 'photo-words' }, time, date, weather));
  load();
  const timers = [setInterval(tick, 1000), setInterval(draw, 60 * 1000), setInterval(load, 10 * 60 * 1000)];
  return { el, stop: () => { timers.forEach(clearInterval); photos.stop(); }, choices: FRAME_SHOWN, restyle: own.restyle };
}

/** @type {Choice[]} */
const NOTES_SHOWN = [['count', 'How many notes', [['', 'Three'], ['1', 'Just the newest'], ['6', 'Six']]], ['pins', 'Notes', [['', 'Pinned up'], ['plain', 'Plain']]]];
/** The newest notes on the message board. @param {() => void} open */
export function notesTile(open) {
  const body = h('div', { class: 'agenda-tile' });
  const load = async () => {
    try {
      const { records } = await api.records('note');
      const today = dayKey(new Date());
      const notes = records.map((/** @type {any} */ x) => x.record).filter((/** @type {any} */ n) => !n.date || n.date >= today).slice(0, Number(own.look.count || 3));
      refill(body, ...(notes.length
        ? own.look.pins ? notes.map((/** @type {any} */ n) => h('div', { class: 'mini-note', style: { borderColor: n.extra.colour || '#F7D046' } }, `${n.pinned ? '📌 ' : ''}${n.title}`))
          : [h('div', { class: 'pinned-notes' }, ...notes.map((/** @type {any} */ n) => h('div', { class: 'pinned-note', style: { background: n.extra.colour || '#F7D046' } }, n.title)))]
        : [h('div', { class: 'medium' }, 'No notes'), h('div', { class: 'small' }, 'Tap to leave one for the family.')]));
    } catch (e) { refill(body, h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  const own = ownLook(load);
  load();
  const timer = setInterval(load, 2 * 60 * 1000);
  return { el: h('button', { class: 'tile', onClick: open }, h('div', { class: 'label' }, 'Message board'), body), stop: () => clearInterval(timer), choices: NOTES_SHOWN, restyle: own.restyle };
}

/** @type {Choice[]} */
const WEEK_SHOWN = [['count', 'How many', [['', 'Four'], ['2', 'Two'], ['8', 'Eight']]], ['page', 'Days to go', [['', 'Show'], ['off', 'Hide']]]];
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
      const first = items.find((/** @type {any} */ x) => x.days > 0);
      const lines = items.slice(0, Number(own.look.count || 4)).map(line);
      refill(body, ...(items.length ? [h('div', { class: 'ring-row' }, first && !own.look.page ? page(first.days === 1 ? 'day' : 'days', first.days) : '', h('div', { class: 'agenda-tile' }, ...lines))]
        : [h('div', { class: 'medium' }, 'Nothing due'), h('div', { class: 'small' }, 'Birthdays, plants and parcels show here.')]));
    } catch (e) { refill(body, h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  const own = ownLook(load);
  load();
  const timer = setInterval(load, 10 * 60 * 1000);
  return { el: h('button', { class: 'tile wide', onClick: open }, h('div', { class: 'label' }, 'Next two weeks'), body), stop: () => clearInterval(timer), choices: WEEK_SHOWN, restyle: own.restyle };
}
