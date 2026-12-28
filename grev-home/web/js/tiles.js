// @ts-check
// Built-in front page tiles. Each returns { el, stop } so timers end when the page changes.
import { api, lastWeather } from './api.js';
import { h, formatTime, dateText } from './ui.js';
import { startOfDay, addDays, sameDay, eventStart, eventEnd, eventColour, timeLabel, loadEvents, dayKey } from './cal.js';
import { SKY_CHOICES, sky } from './sky.js';
import { state } from './main.js';
import { EMOJI_CHOICE, TITLE_CHOICE, emojiOf } from './tile-look.js';
import { EVERY_CHOICE, FIT_CHOICE, ORDER_CHOICE, PHOTO_SOURCES, LOCK_PHOTO_CHOICES, SWAP_CHOICE, VIDEOS_CHOICE, slides } from './slides.js';
import { LIVE, known, page, picked, whoChoice } from './live.js';
import { play } from './player.js';
import { openViewer } from './views/photos.js';
import { drawingOf, wordsOf } from './note-media.js';
import { birthdaysAhead } from './views/family.js';
import { PERIODS, earns, leaderboard, nameOfChore, ownersOf, peopleFor, tickChore } from './chores.js';

/** @param {string} tag @param {Record<string, any>} attrs */
function svg(tag, attrs, /** @type {Node[]} */ ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  el.append(...children);
  return el;
}

/** @param {Date} now @param {boolean} seconds @param {boolean} numbers */
function analogueClock(now, seconds, numbers) {
  const minute = now.getMinutes() + now.getSeconds() / 60;
  const hand = (/** @type {number} */ turn, /** @type {number} */ length, /** @type {number} */ width, colour = 'currentColor') =>
    svg('line', { x1: 50, y1: 50, x2: 50, y2: 50 - length, stroke: colour, 'stroke-width': width, 'stroke-linecap': 'round', transform: `rotate(${turn * 360} 50 50)` });
  return svg('svg', { viewBox: '0 0 100 100', class: 'analogue' },
    svg('circle', { cx: 50, cy: 50, r: 48, class: 'dial' }),
    ...Array.from({ length: 12 }, (_, i) => svg('line', { x1: 50, y1: 6, x2: 50, y2: numbers ? 8 : i % 3 ? 10 : 14, stroke: 'currentColor', 'stroke-width': i % 3 ? 1.5 : 3, transform: `rotate(${i * 30} 50 50)` })),
    ...(numbers ? Array.from({ length: 12 }, (_, i) => svg('text', { x: 50 + Math.sin(((i + 1) * Math.PI) / 6) * 35.5, y: 50 - Math.cos(((i + 1) * Math.PI) / 6) * 35.5 + 3.3, 'text-anchor': 'middle', 'font-size': 9.5, fill: 'currentColor' }, document.createTextNode(String(i + 1)))) : []),
    hand((now.getHours() % 12 + minute / 60) / 12, 24, 5), hand(minute / 60, 36, 3.5), ...(seconds ? [hand(now.getSeconds() / 60, 40, 1.2, 'var(--accent)')] : []),
    svg('circle', { cx: 50, cy: 50, r: 3, fill: 'var(--accent)' }));
}

/** The time with a ring round it, that fills as the day goes by. @param {Date} now @param {string} text */
function dayRing(now, text) {
  const gone = (now.getHours() * 60 + now.getMinutes()) / 1440;
  const ring = { cx: 50, cy: 50, r: 45, fill: 'none', 'stroke-width': 6 };
  return svg('svg', { viewBox: '0 0 100 100', class: 'analogue' },
    svg('circle', { ...ring, stroke: 'currentColor', 'stroke-opacity': 0.2 }),
    svg('circle', { ...ring, stroke: 'var(--accent)', 'stroke-linecap': 'round', pathLength: 100, 'stroke-dasharray': `${gone * 100} 100`, transform: 'rotate(-90 50 50)' }),
    svg('text', { x: 50, y: 50 + 100 / text.length / 2.6, 'text-anchor': 'middle', 'font-size': Math.min(26, 128 / text.length), fill: 'currentColor' }, document.createTextNode(text)));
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
/** Whether it has a sky behind it, and what the sky's like. @param {Record<string, string>} look @returns {Choice[]} */
const skyShown = (look) => [['sky', 'Sky', [['', 'Show'], ['off', 'Hide']]], ...(look.sky ? [] : SKY_CHOICES)];
/** What's under the Sky heading when a tile is held. */
export const SKY_GROUP = ['sky', ...SKY_CHOICES.map(([id]) => id)];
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
  ['face', 'Clock', [['', 'Digital'], ['stack', 'Hours over minutes'], ['cards', 'Cards'], ['analogue', 'Hands'], ['numbers', 'Hands and numbers'], ['ring', 'Ring of the day'], ['words', 'Words']]],
  ['hours', '12 or 24 hour', [['', 'Usual'], ['12h', '12 hour'], ['24h', '24 hour']]],
  ['seconds', 'Seconds', [['', 'Hide'], ['on', 'Show']]],
  ['date', 'Date', [['', 'Friday 4 December'], ['short', 'Fri 4 Dec'], ['week', 'With the week number'], ['day', 'Just the day'], ['off', 'Hide']]],
];
/** Which week of the year it is: week 1 has the year's first Thursday. @param {Date} day */
function weekNumber(day) {
  const thursday = addDays(startOfDay(day), 3 - ((day.getDay() + 6) % 7));
  return 1 + Math.floor(Math.round((thursday.getTime() - new Date(thursday.getFullYear(), 0, 1).getTime()) / 86400000) / 7);
}
/** Writes the time and date, if they've changed. @param {HTMLElement} time @param {HTMLElement} date @param {Record<string, string>} look @param {string} format */
export function writeClock(time, date, look, format) {
  const now = new Date();
  const seconds = !!look.seconds;
  const text = formatTime(now, look.hours || format).replace(/:\d\d/, (m) => (seconds ? `${m}:${String(now.getSeconds()).padStart(2, '0')}` : m));
  const key = `${look.face} ${text}`;
  if (time.dataset.now !== key) {
    time.dataset.now = key;
    time.replaceChildren(...(look.face === 'analogue' || look.face === 'numbers' ? [analogueClock(now, seconds, look.face === 'numbers')] : look.face === 'ring' ? [dayRing(now, text)]
      : look.face === 'stack' ? [h('span', { class: 'stack' }, ...text.split(/[: ]/).map((part) => h('span', { class: /\d/.test(part) ? '' : 'half' }, part.padStart(/\d/.test(part) ? 2 : 0, '0'))))] : look.face === 'words' ? [inWords(now)]
      : look.face === 'cards' ? [...text].map((c) => (/\d/.test(c) ? h('span', { class: 'card-digit' }, c) : c)) : [text]));
    // How wide the time is, so it fills the tile.
    time.style.setProperty('--letters', String(look.face === 'words' ? 12 : text.length * (look.face === 'cards' ? 1.35 : 1)));
  }
  const day = look.date === 'off' ? '' : look.date === 'day' ? now.toLocaleDateString('en-GB', { weekday: 'long' })
    : dateText(now, look.date === 'short' ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long' }) + (look.date === 'week' ? ` · Week ${weekNumber(now)}` : '');
  if (date.textContent !== day) date.textContent = day;
}

/** Places to show the time in as well. @type {Record<string, [string, string]>} */
const PLACES = {
  uk: ['London', 'Europe/London'], spain: ['Spain', 'Europe/Madrid'], france: ['Paris', 'Europe/Paris'], poland: ['Warsaw', 'Europe/Warsaw'], greece: ['Athens', 'Europe/Athens'], turkey: ['Istanbul', 'Europe/Istanbul'],
  dubai: ['Dubai', 'Asia/Dubai'], india: ['Delhi', 'Asia/Kolkata'], thailand: ['Bangkok', 'Asia/Bangkok'], china: ['Hong Kong', 'Asia/Hong_Kong'], philippines: ['Manila', 'Asia/Manila'], japan: ['Tokyo', 'Asia/Tokyo'], perth: ['Perth', 'Australia/Perth'],
  sydney: ['Sydney', 'Australia/Sydney'], auckland: ['Auckland', 'Pacific/Auckland'], lagos: ['Lagos', 'Africa/Lagos'], cape: ['Cape Town', 'Africa/Johannesburg'], brazil: ['São Paulo', 'America/Sao_Paulo'],
  newyork: ['New York', 'America/New_York'], chicago: ['Chicago', 'America/Chicago'], denver: ['Denver', 'America/Denver'], la: ['Los Angeles', 'America/Los_Angeles'], hawaii: ['Hawaii', 'Pacific/Honolulu'],
};
/** @param {Record<string, string>} look @returns {Choice[]} */
const CLOCK_SHOWN = (look) => [
  ...CLOCK_FACES,
  ['part', 'At the top', [['', 'Time of day'], ['hello', 'A greeting'], ['off', 'Nothing']]],
  ['sun', 'Sunrise and sunset', [['', 'Show'], ['off', 'Hide']]],
  ['places', 'The time somewhere else', [['', 'Nowhere'], ...Object.entries(PLACES).map(([id, [name]]) => /** @type {[string, string]} */ ([id, name]))], 'many'],
  ...skyShown(look),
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
  const places = h('div', { class: 'places' });
  const tick = () => {
    const now = new Date();
    const hour = now.getHours();
    const name = own.look.part === 'off' ? '' : hour < 5 || hour >= 21 ? 'Night' : hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening';
    const said = own.look.part === 'hello' ? `Good ${name.toLowerCase()}${state.member ? `, ${state.member.name}` : ''}` : name;
    if (part.textContent !== said) part.textContent = said;
    writeClock(time, date, own.look, format);
    const elsewhere = (picked(own.look, 'places') || []).filter((id) => PLACES[id]);
    const minute = elsewhere.length ? `${elsewhere} ${hour}:${now.getMinutes()} ${own.look.hours || ''}` : '';
    if (places.dataset.now === minute) return;
    places.dataset.now = minute;
    places.replaceChildren(...elsewhere.map((id) => {
      const there = new Date(now.toLocaleString('en-US', { timeZone: PLACES[id][1] }));
      const days = Math.round((startOfDay(there).getTime() - startOfDay(now).getTime()) / 86400000);
      return h('span', null, PLACES[id][0], h('b', null, formatTime(there, own.look.hours || format)), days ? h('small', null, days > 0 ? 'tomorrow' : 'yesterday') : '');
    }));
  };
  const paint = () => {
    el.classList.toggle('with-sky', !own.look.sky);
    el.dataset.face = own.look.face || '';
    const ends = own.look.sun ? null : scene.ends(report);
    sun.replaceChildren(...(ends ? ends.map(([name, at]) => h('span', null, name, h('b', null, formatTime(new Date(at), own.look.hours || format)))) : []));
    scene.path(!!ends);
    tick();
    scene.paint(report, false, own.look, [part, time, date]);
  };
  const load = async () => {
    report = await api.weather().catch(() => report);
    paint();
  };
  const own = ownLook(() => paint());
  const el = h('div', { class: 'tile wide clock-tile' }, scene.el, part, time, date, places, sun);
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

/** @param {Record<string, string>} look @returns {Choice[]} */
const WEATHER_SHOWN = (look) => [
  TITLE_CHOICE,
  ['show', 'Show', [['', 'Everything'], ['now', 'Just now'], ['days', 'Just the days ahead']]],
  ['facts', 'Also show', [['', 'Nothing else'], ['rain', 'Chance of rain'], ['wind', 'Wind'], ['range', 'High and low'], ['uv', 'UV'], ['humidity', 'Humidity'], ['sun', 'Sunrise and sunset'], ['tip', 'What to wear']], 'many'],
  .../** @type {Choice[]} */ (look.show === 'days' ? [] : [['hours', 'The next 12 hours', [['', 'A line, with rain'], ['icons', 'Hour by hour'], ['off', 'Hide']]]]),
  .../** @type {Choice[]} */ (look.show === 'now' ? [] : [['ahead', 'Days ahead', [['', 'Four'], ['3', 'Three'], ['5', 'Five'], ['7', 'A week']]]]),
  ['units', 'Temperature in', [['', '°C'], ['f', '°F']]],
  ...skyShown(look),
];
/** The weather over the next 12 hours, hour by hour. @param {any[]} hours @param {(t: number) => string} warm */
const hourByHour = (hours, warm) => h('div', { class: 'hour-icons' }, ...hours.slice(0, 13).filter((_, i) => i % 2 === 0).map((x, i) => h('div', null, i ? x.time.slice(11, 16) : 'Now', h('b', null, x.icon), warm(x.temperature), x.rainChance >= 30 ? h('small', null, `💧${x.rainChance}%`) : '')));
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** What else there is to say about the weather. @param {any} r @param {(t: number) => string} warm @returns {Record<string, string>} */
function weatherFacts(r, warm) {
  const today = r.days[0] || {};
  const clock = (/** @type {string} */ t) => formatTime(new Date(t), state.status ? state.status.timeFormat : '24h');
  return {
    rain: `💧 ${today.rainChance || 0}% rain`, wind: `💨 ${Math.round(r.now.windSpeed)} mph${r.now.windDirection != null ? ` ${COMPASS[Math.round(r.now.windDirection / 45) % 8]}` : ''}`,
    range: today.max != null ? `↑ ${warm(today.max)} ↓ ${warm(today.min)}` : '', uv: today.uvMax != null ? `🧴 UV ${Math.round(today.uvMax)}` : '', humidity: r.now.humidity != null ? `💦 ${r.now.humidity}% humid` : '',
    sun: today.sunrise && today.sunset ? `🌅 ${clock(today.sunrise)} 🌇 ${clock(today.sunset)}` : '', tip: (r.tips || [])[0] || '',
  };
}
/** The temperature over the next 12 hours, with any rain under it. @param {any[]} hours @param {(t: number) => string} warm */
function hoursAhead(hours, warm) {
  const next = hours.slice(0, 13);
  if (next.length < 4) return '';
  const temps = next.map((x) => x.temperature);
  const [low, high] = [Math.min(...temps), Math.max(...temps)];
  const points = next.map((x, i) => `${(i / (next.length - 1)) * 100} ${78 - ((x.temperature - low) / Math.max(2, high - low)) * 60}`);
  return h('div', { class: 'hours-ahead' },
    svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none' },
      ...next.slice(0, -1).map((x, i) => svg('rect', { x: (i / (next.length - 1)) * 100 + 0.8, width: 100 / (next.length - 1) - 1.6, y: 100 - x.rainChance * 0.7, height: x.rainChance * 0.7, class: 'rain-chance' })),
      svg('path', { d: `M${points.join('L')}L100 100L0 100z`, class: 'under' }), svg('path', { d: `M${points.join('L')}`, class: 'line' })),
    h('div', null, ...next.filter((_, i) => i % 3 === 0).map((x, i) => h('span', null, i ? x.time.slice(11, 16) : 'Now', h('b', null, warm(x.temperature))))));
}
/** @param {() => void} [open] */
export function weatherTile(open) {
  const scene = sky();
  const label = h('div', { class: 'label' }, 'Weather');
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', flex: '1', minHeight: '0' } }, h('div', { class: 'small' }, 'Loading weather…'));
  /** @type {any} */
  let latest = lastWeather;
  const draw = () => {
    const report = latest;
    const { look } = own;
    const warm = (/** @type {number} */ t) => `${Math.round(look.units ? t * 1.8 + 32 : t)}°`;
    label.textContent = look.title || 'Weather';
    el.classList.toggle('with-sky', !!report && !own.look.sky);
    if (!report) {
      refill(body, h('div', { class: 'medium' }, 'No location set'), h('div', { class: 'small' }, 'Choose your town in Settings → Location.'));
      return;
    }
    scene.paint(report, true, look);
    const facts = weatherFacts(report, warm);
    const also = (picked(look, 'facts') || []).map((id) => facts[id]).filter(Boolean);
    refill(body, 
      look.show === 'days' ? '' : h('div', { class: 'row', style: { gap: '14px' } },
        h('span', { class: 'icon' }, report.now.icon),
        h('span', { class: 'big' }, warm(report.now.temperature)),
        h('div', null, h('div', { class: 'medium' }, report.now.summary),
          h('div', { class: 'small' }, `Feels ${warm(report.now.feelsLike)} · ${report.place.split(',')[0]}${report.stale ? ' · offline' : ''}`))),
      also.length ? h('div', { class: 'facts-line' }, ...also.map((fact) => h('span', null, fact))) : '',
      look.hours === 'off' || look.show === 'days' ? '' : look.hours ? hourByHour(report.hours || [], warm) : hoursAhead(report.hours || [], warm),
      look.show === 'now' ? '' : h('div', { class: look.ahead ? 'forecast all' : 'forecast' }, ...report.days.slice(0, Number(look.ahead || 4)).map((/** @type {any} */ d) =>
        h('div', null, new Date(d.date).toLocaleDateString('en-GB', { weekday: 'short' }), h('b', null, d.icon), `${warm(d.max)} / ${warm(d.min)}`))));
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
  const el = h(open ? 'button' : 'div', { class: 'tile wide', onClick: open }, scene.el, label, body);
  if (latest) draw();
  load();
  const timers = [setInterval(() => latest && scene.paint(latest, true, own.look), 60 * 1000), setInterval(load, 10 * 60 * 1000)];
  return { el, stop: () => timers.forEach(clearInterval), choices: WEATHER_SHOWN, restyle: own.restyle };
}

/** @returns {Choice[]} */
const AGENDA_SHOWN = () => [
  TITLE_CHOICE,
  ['days', 'Show', [['', 'Today and tomorrow'], ['1', 'Just today'], ['3', 'Three days'], ['7', 'A week']]],
  whoChoice('Whose', [['family', 'The whole family']]),
  ['kinds', 'What', [['', 'Everything'], ['plans', 'Just plans'], ['shifts', 'Just work and school']]],
  ['most', 'From each day', [['', 'Up to four'], ['2', 'Two'], ['8', 'Eight'], ['30', 'Everything']]],
  ['next', 'How long until the next thing', [['', 'Hide'], ['on', 'Show']]],
  ['day', 'The day as a line', [['', 'Show'], ['off', 'Hide']]],
  ['place', 'Where it is', [['', 'Hide'], ['on', 'Show']]],
  ['style', 'Each thing', [['', 'A dot'], ['bar', 'A coloured edge'], ['block', 'A block of colour']]],
];
/** "in 2 hours 10 minutes". @param {number} time */
function howLong(time) {
  const minutes = Math.max(1, Math.round((time - Date.now()) / 60000));
  const [days, hours] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60)];
  const some = (/** @type {number} */ n, /** @type {string} */ one) => (n ? `${n} ${one}${n === 1 ? '' : 's'}` : '');
  return `in ${(days ? [some(days, 'day'), some(hours, 'hour')] : [some(hours, 'hour'), some(minutes % 60, 'minute')]).filter(Boolean).join(' ')}`;
}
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
  const label = h('div', { class: 'label' }, 'Coming up');
  const body = h('div', { class: format === '12h' ? 'agenda-tile long-times' : 'agenda-tile' }, h('div', { class: 'small' }, 'Loading…'));
  const load = async () => {
    const today = startOfDay(new Date());
    const days = Number(own.look.days || 2);
    try {
      const now = Date.now();
      const { look } = own;
      const who = picked(look, 'who');
      const all = (await loadEvents(today, addDays(today, days))).filter((e) => {
        const people = e.people && e.people.length ? e.people : [e.memberId];
        return (!who || people.some((id) => who.includes(id || 'family'))) && (!look.kinds || e.shift === (look.kinds === 'shifts'));
      });
      const next = look.next && all.find((e) => !e.allDay && eventStart(e).getTime() > now);
      const events = all.filter((e) => eventEnd(e).getTime() > now || e.allDay);
      /** @param {Date} day @param {string} label */
      const group = (day, label) => {
        const list = events.filter((e) => sameDay(eventStart(e), day) || (eventStart(e) < day && eventEnd(e) > day)).slice(0, Number(look.most || 4));
        return list.length ? [h('div', { class: 'label' }, label), ...list.map((e) => h('div', { class: 'agenda-line', style: look.style ? { borderColor: eventColour(e, members), background: look.style === 'block' ? eventColour(e, members) : '' } : {} },
          look.style ? '' : h('span', { class: 'dot', style: { background: eventColour(e, members) } }),
          h('span', { class: 'when' }, timeLabel(e, format, day)), h('span', { class: 'what' }, e.title, look.place && e.location ? h('small', null, ` · ${e.location}`) : '')))] : [];
      };
      const lines = Array.from({ length: days }, (_, i) => addDays(today, i)).flatMap((day, i) =>
        group(day, ['Today', 'Tomorrow'][i] || day.toLocaleDateString('en-GB', { weekday: 'long' })));
      label.textContent = look.title || 'Coming up';
      body.dataset.style = look.style || '';
      refill(body, next ? h('div', { class: 'next-up' }, h('div', { class: 'medium' }, next.title), h('div', { class: 'small' }, howLong(eventStart(next).getTime()))) : '', look.day ? '' : dayLine(all, members), ...(lines.length ? lines : [h('div', { class: 'medium' }, 'Nothing coming up'), h('div', { class: 'small' }, 'Tap to add something to the family calendar.')]));
    } catch (e) {
      refill(body, h('div', { class: 'small' }, /** @type {Error} */ (e).message));
    }
  };
  const own = ownLook(load);
  load();
  let minutes = 0;
  const timer = setInterval(() => { minutes++; if (own.look.next || minutes % 5 === 0) load(); }, 60 * 1000);
  return { el: h('button', { class: 'tile wide', onClick: open }, label, body), stop: () => clearInterval(timer), choices: AGENDA_SHOWN, restyle: own.restyle };
}

/** How the chores tile can show them. @param {Record<string, string>} look @returns {Choice[]} */
const CHORES_SHOWN = (look) => [
  TITLE_CHOICE,
  ['show', 'Show', [['', 'Who has what left'], ['list', 'A list to tick off'], ['mine', 'A list of mine'], ['leaders', 'Leaderboard'], ['both', 'List and leaderboard']]],
  .../** @type {Choice[]} */ (look.show === 'leaders' ? [] : [whoChoice('Whose', [['anyone', 'Anyone’s']]), ['ring', 'How much is done', [['', 'A ring'], ['bar', 'A bar'], ['off', 'Hide']]]]),
  .../** @type {Choice[]} */ (['list', 'mine', 'both'].includes(look.show) ? [
    ['same', 'The same chore for several people', [['', 'One line each'], ['on', 'Together on one line']]],
    ['sort', 'Order', [['', 'As they were added'], ['who', 'By person'], ['points', 'Most points first'], ['name', 'A to Z']]],
    ['done', 'Finished chores', [['', 'At the bottom'], ['off', 'Hide']]],
    ['worth', 'What they earn', [['', 'Show'], ['off', 'Hide']]]] : []),
  .../** @type {Choice[]} */ (look.show === 'leaders' || look.show === 'both' ? [['period', 'Leaderboard for', [['', 'This week'], ['day', 'Today'], ['month', 'This month'], ['year', 'This year'], ['all', 'All time']]]] : []),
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
  const list = (chores, day) => {
    const { sort, same, done } = own.look;
    const place = (/** @type {import('./chores.js').Chore} */ c) => people.findIndex((p) => p.id === ownersOf(c)[0]);
    const shown = chores.filter((c) => !done || !c.done).sort((a, b) => Number(a.done) - Number(b.done)
      || (sort === 'who' ? place(a) - place(b) : sort === 'points' ? b.points - a.points : sort === 'name' ? nameOfChore(a).localeCompare(nameOfChore(b)) : 0));
    /** @type {Map<string, import('./chores.js').Chore[]>} */
    const lines = new Map();
    for (const c of shown) { const key = same ? nameOfChore(c) : `${c.id} ${c.memberId}`; lines.set(key, [...(lines.get(key) || []), c]); }
    return h('div', { class: 'tile-chores', 'data-day': day }, ...[...lines.values()].map((line) => (line.length > 1 ? together(line, day) : single(line[0], day))));
  };
  const worth = (/** @type {import('./chores.js').Chore} */ c) => (own.look.worth ? '' : h('span', { class: 'points' }, earns(c)));
  /** The same chore for several people: a tick each, in their colours. @param {import('./chores.js').Chore[]} chores @param {string} day */
  const together = (chores, day) => h('div', { class: chores.every((c) => c.done) ? 'tile-chore done' : 'tile-chore' }, h('span', { class: 'what' }, nameOfChore(chores[0])),
    ...chores.map((c) => {
      const p = people.find((x) => x.id === ownersOf(c)[0]) || people[people.length - 1];
      return h('span', { class: c.done ? 'tick whose done' : 'tick whose', 'data-id': `${c.id} ${c.memberId}`, role: 'button', 'aria-label': `${nameOfChore(c)}, ${p.name}`, style: { borderColor: p.colour, background: c.done ? p.colour : '' },
        onClick: async (/** @type {Event} */ e) => { e.stopPropagation(); if (await tickChore(c, day)) load(); } }, c.done ? '✓' : p.name[0]);
    }), worth(chores[0]));
  /** @param {import('./chores.js').Chore} c @param {string} day */
  const single = (c, day) => h('div', { class: c.done ? 'tile-chore done' : 'tile-chore', 'data-id': c.id,
    onClick: async (/** @type {Event} */ e) => { e.stopPropagation(); if (await tickChore(c, day)) load(); } },
    h('span', { class: 'tick' }, c.done ? '✓' : ''), h('span', { class: 'what' }, nameOfChore(c)),
    ...ownersOf(c).map((id) => h('span', { class: 'dot', style: { background: (people.find((p) => p.id === id) || people[people.length - 1]).colour } })), worth(c));
  /** A ring that fills as chores are done, in the colours of who they were for. @param {import('./chores.js').Chore[]} done @param {number} left */
  const doneRing = (done, left) => {
    const each = 100 / (done.length + left || 1);
    if (own.look.ring === 'bar') return h('span', { class: 'done-bar' }, ...done.map((c) => h('i', { style: { width: `${each}%`, background: (people.find((p) => p.id === ownersOf(c)[0]) || people[people.length - 1]).colour } })));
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
      const who = picked(own.look, 'who');
      const chores = who ? all.filter((c) => ownersOf(c).some((id) => who.includes(id || 'anyone'))) : show === 'mine' && me ? all.filter((c) => ownersOf(c).includes(me.grevId) || (ownersOf(c).includes(null) && peopleFor(c.for).some((m) => m.grevId === me.grevId))) : all;
      const left = chores.filter((c) => !c.done && !c.anytime);
      label.textContent = own.look.title || (show === 'leaders' ? `🏆 ${(PERIODS.find(([id]) => id === period) || PERIODS[1])[1]}` : 'Chores');
      const none = withList && !chores.length;
      refill(body, ...[
        none ? h('div', { class: 'medium' }, 'No chores today') : withList ? h('div', { class: own.look.ring === 'bar' ? 'ring-row under' : 'ring-row' }, own.look.ring === 'off' ? '' : doneRing(chores.filter((c) => c.done), left.length),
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

/** @param {Record<string, string>} look @returns {Choice[]} */
const DINNER_SHOWN = (look) => [
  TITLE_CHOICE,
  ['show', 'Show', [['', 'Tonight'], ['day', 'All of today’s meals'], ['days', 'The next few dinners']]],
  .../** @type {Choice[]} */ (look.show === 'days' ? [['count', 'How many days', [['', 'Four'], ['3', 'Three'], ['7', 'A week']]]] : []),
  .../** @type {Choice[]} */ (look.show ? [['pictures', 'Pictures', [['', 'Hide'], ['on', 'Show']]]] : [
    ['plate', 'Picture', [['', 'White plate'], ['blue', 'Blue plate'], ['wood', 'Wooden board'], ['photo', 'The recipe’s photo'], ['off', 'None']]],
    ['after', 'Once dinner’s over', [['', 'Leave it'], ['19', 'Tomorrow’s from 7pm'], ['20', 'Tomorrow’s from 8pm'], ['21', 'Tomorrow’s from 9pm']]],
    ['needs', 'What’s missing for it', [['', 'Show'], ['off', 'Hide']]],
    ['thaw', 'What to take out of the freezer', [['', 'Hide'], ['on', 'Show']]]]),
];
/** What goes on the plate. @type {[RegExp, string][]} */
const DISHES = [[/pizza/, '🍕'], [/burger/, '🍔'], [/fish|salmon|cod|tuna|prawn/, '🐟'], [/spag|pasta|lasagne|bolog|macaroni|carbonara/, '🍝'], [/curry|korma|masala|dhal|dal/, '🍛'],
  [/taco|fajita|burrito|wrap/, '🌮'], [/noodle|ramen|stir/, '🍜'], [/sushi/, '🍣'], [/soup|stew|casserole|chilli|hotpot/, '🍲'], [/salad/, '🥗'], [/hot ?dog|sausage|bangers/, '🌭'], [/egg|omelette|fry.?up/, '🍳'],
  [/pie|quiche/, '🥧'], [/roast|chicken|turkey|nugget/, '🍗'], [/steak|beef|lamb|pork|gammon|chop/, '🥩'], [/rice|risotto|paella/, '🍚'], [/chips|takeaway/, '🍟'], [/sandwich|toastie|toast/, '🥪'], [/potato|mash/, '🥔'], [/pancake|waffle/, '🥞']];
/** @param {string} dish */
export const dishIcon = (dish) => (DISHES.find(([name]) => name.test(dish.toLowerCase())) || ['', '🍽️'])[1];
/** Dinner on a plate, steaming when it's nearly time. @param {any} meal @param {string} kind @param {boolean} tonight */
const plate = (meal, kind, tonight) => h('span', { class: `plate ${kind}${tonight && new Date().getHours() >= 16 && new Date().getHours() < 20 ? ' hot' : ''}` }, meal.emoji || dishIcon(meal.text),
  kind === 'photo' && meal.photo ? h('img', { src: meal.photo, alt: '', referrerpolicy: 'no-referrer', onError: (/** @type {Event} */ e) => /** @type {Element} */ (e.target).remove() }) : '');
/** Tonight's dinner from the meal plan. @param {() => void} open */
export function dinnerTile(open) {
  const label = h('div', { class: 'label' }, 'Dinner');
  const body = h('div', { class: 'agenda-tile' });
  const load = async () => {
    try {
      const { look } = own;
      const { show } = look;
      label.textContent = look.title || 'Dinner';
      const later = !show && !!look.after && new Date().getHours() >= Number(look.after);
      const { meals } = await api.mealPlan(dayKey(addDays(new Date(), later ? 1 : 0)), show === 'days' ? Number(look.count || 4) : 1);
      const listed = show ? meals.filter((/** @type {any} */ m) => show === 'day' || m.slot === 'dinner') : [];
      if (listed.length) {
        refill(body, ...listed.map((/** @type {any} */ m) => h('div', { class: 'agenda-line' }, h('span', { class: 'when' },
          show === 'day' ? m.slot[0].toUpperCase() + m.slot.slice(1) : new Date(`${m.day}T12:00`).toLocaleDateString('en-GB', { weekday: 'short' })), h('span', { class: 'what' }, look.pictures ? `${m.emoji || dishIcon(m.text)} ` : '', m.text))));
        return;
      }
      const dinner = meals.find((/** @type {any} */ m) => m.slot === 'dinner');
      const missing = dinner && !look.needs ? [...new Set(dinner.needs.filter((/** @type {any} */ n) => n.state === 'out' || n.state === 'short').map((/** @type {any} */ n) => n.name))] : [];
      const thaw = dinner && look.thaw ? dinner.defrost || [] : [];
      refill(body, h('div', { class: 'ring-row' }, dinner && look.plate !== 'off' ? plate(dinner, look.plate || '', !later) : '', h('div', null,
        h('div', { class: 'medium' }, dinner ? dinner.text : 'Not planned'), h('div', { class: 'small' }, missing.length ? `⚠️ Needs ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}` : dinner ? (later ? 'Dinner tomorrow' : 'Dinner tonight') : 'Tap to plan the week'),
        thaw.length ? h('div', { class: 'small' }, `🧊 Take out ${thaw.slice(0, 3).join(', ')}`) : '')));
    } catch (e) { refill(body, h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  const own = ownLook(load);
  load();
  const timer = setInterval(load, 10 * 60 * 1000);
  return { el: h('button', { class: 'tile', onClick: open }, label, body), stop: () => clearInterval(timer), choices: DINNER_SHOWN, restyle: own.restyle };
}

/** What every tile that opens something can show, and how. @type {Choice[]} */
export const OPENER_SHOWN = [TITLE_CHOICE, ['show', 'Show', [['', 'Everything'], ['name', 'Icon and name'], ['icon', 'Just the icon']]]];
/** @type {Choice[]} */
export const ICON_SHOWN = [
  EMOJI_CHOICE,
  ['isize', 'Icon size', [['', 'Standard'], ['small', 'Small'], ['large', 'Large'], ['huge', 'Very large']]],
  ['beside', 'Icon and words', [['', 'Standard'], ['side', 'Side by side'], ['middle', 'In the middle']]],
  ['wash', 'Behind the icon', [['', 'Nothing'], ['circle', 'A circle'], ['square', 'A square'], ['shine', 'A glow']]],
];
/** What's under the Icon heading when a tile is held. */
export const ICON_GROUP = ['symbol', 'brand', ...ICON_SHOWN.map(([id]) => id)];
/** @param {HTMLElement} el @param {Record<string, string>} look */
export function dressOpener(el, look) {
  for (const what of ['show', 'brand', 'isize', 'beside', 'wash']) el.dataset[what] = look[what] || '';
}
/** Two alternative symbols for each shortcut, kept with that tile’s layout. @type {Record<string, string[]>} */
const symbols = {
  today: ['🌄', '🗓️'], news: ['🗞️', '🌍'], calendar: ['🗓️', '📆'], school: ['🎒', '✏️'], 'weather-page': ['☀️', '🌡️'],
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
  const name = h('div', { class: 'medium' }, title);
  const about = h('div', { class: 'small' }, subtitle);
  const photo = /** @type {HTMLImageElement} */ (h('img', { class: 'tile-photo', alt: '', hidden: true, referrerpolicy: 'no-referrer', onError: () => { photo.hidden = true; el.classList.remove('pictured'); } }));
  const tapped = () => {
    const station = id === 'radio' && own.look.plays && known.stations.find((s) => s.id === own.look.plays);
    if (station) play(station); else open();
  };
  const el = h('button', { class: 'tile launch', onClick: tapped }, photo, picture, name, about);
  const live = Object.hasOwn(LIVE, id) ? LIVE[id] : null;
  let shown = '';
  let asked = 0;
  const draw = async () => {
    const turn = ++asked;
    const { look } = own;
    dressOpener(el, look);
    name.textContent = look.title || title;
    /** @type {import('./live.js').Live} */
    let now = {};
    // Turned off with one choice for all of them, before each had its own.
    if (live && look.live !== 'off') try { now = await live.now(look); } catch { /* as it usually is */ }
    if (turn !== asked) return;
    const key = JSON.stringify([look.symbol, look.emoji, now.icon instanceof HTMLElement ? now.icon.outerHTML : now.icon, now.text, now.photo]);
    if (key === shown) return;
    shown = key;
    picture.replaceChildren((look.emoji && emojiOf(look.emoji)) || symbols[id]?.[Number(look.symbol || 0) - 1] || now.icon || icon);
    about.textContent = now.text || subtitle;
    photo.hidden = !now.photo;
    if (now.photo) photo.src = now.photo;
    el.classList.toggle('pictured', !!now.photo);
    el.classList.toggle('live', !!now.on);
  };
  const own = ownLook(() => { draw(); });
  draw();
  if (id === 'radio') api.radioFavourites().then((stations) => { known.stations = stations; }, () => {});
  const timer = live ? setInterval(draw, live.every * 1000) : 0;
  /** @param {Record<string, string>} look @returns {Choice[]} */
  const choices = (look) => [...OPENER_SHOWN, ...(live && live.choices ? live.choices(look) : []),
    ...(symbols[id] ? [/** @type {Choice} */ (['symbol', 'Symbol', [['', 'Automatic'], ...symbols[id].map((s, i) => /** @type {[string, string]} */ ([String(i + 1), s]))]])] : []), ...ICON_SHOWN];
  return { el, stop: () => clearInterval(timer), choices, restyle: own.restyle };
}

/** @param {Record<string, string>} look @returns {Choice[]} */
const FRAME_SHOWN = (look) => [
  ...PHOTO_SOURCES, EVERY_CHOICE, SWAP_CHOICE, ORDER_CHOICE, FIT_CHOICE, VIDEOS_CHOICE, ...LOCK_PHOTO_CHOICES,
  ['over', 'Over the photo', [['', 'Nothing'], ['time', 'Time'], ['date', 'Time and date'], ['weather', 'Time, date and weather']]],
  .../** @type {Choice[]} */ (look.over ? [['corner', 'Where the words go', [['', 'Bottom left'], ['br', 'Bottom right'], ['tl', 'Top left'], ['tr', 'Top right'], ['mid', 'In the middle']]], ...CLOCK_FACES.slice(0, look.over === 'time' ? 3 : 4)] : []),
  ['mount', 'Frame', [['', 'None'], ['white', 'White'], ['black', 'Black'], ['wood', 'Wooden'], ['gold', 'Gold'], ['polaroid', 'Polaroid']]],
  ['tone', 'Colours', [['', 'As they were taken'], ['mono', 'Black and white'], ['old', 'Old-fashioned'], ['warm', 'Warmer'], ['faded', 'Faded'], ['vivid', 'Brighter']]],
  ['sun', 'Sun and moon', [['', 'Hide'], ['on', 'Show']]],
  .../** @type {Choice[]} */ (look.sun ? [SKY_CHOICES.find(([id]) => id === 'moon')] : []),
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
  const tick = () => writeClock(time, date, { ...own.look, date: own.look.over === 'time' ? 'off' : own.look.date || '' }, format);
  const draw = () => {
    const { over } = own.look;
    photos.play(own.look);
    for (const what of ['corner', 'mount', 'tone', 'face']) el.dataset[what] = own.look[what] || '';
    el.classList.toggle('with-time', !!over);
    el.classList.toggle('with-sun', !!own.look.sun);
    scene.path(true);
    scene.paint(report, false, { moon: own.look.moon || '' });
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
const NOTES_SHOWN = [
  TITLE_CHOICE,
  ['count', 'How many notes', [['', 'Three'], ['1', 'Just the newest'], ['6', 'Six'], ['12', 'Twelve']]],
  ['which', 'Which notes', [['', 'All of them'], ['pinned', 'Just pinned ones'], ['me', 'Just ones for me']]],
  ['pins', 'Notes', [['', 'Pinned up'], ['tape', 'Taped up'], ['plain', 'Plain']]],
  ['board', 'Board', [['', 'None'], ['cork', 'Cork'], ['slate', 'Blackboard'], ['white', 'Whiteboard']]],
  ['paper', 'Paper', [['', 'Each note’s own colour'], ['yellow', 'Yellow'], ['pink', 'Pink'], ['blue', 'Blue'], ['white', 'White']]],
  ['from', 'Who it’s from', [['', 'Hide'], ['on', 'Show']]],
];
/** @type {Record<string, string>} */
const PAPERS = { yellow: '#F7D046', pink: '#FFB3CC', blue: '#A8D8FF', white: '#FBFBF8' };
/** The newest notes on the message board. @param {() => void} open */
export function notesTile(open) {
  const label = h('div', { class: 'label' }, 'Message board');
  const body = h('div', { class: 'agenda-tile' });
  const el = h('button', { class: 'tile', onClick: open }, label, body);
  const load = async () => {
    try {
      const { records } = await api.records('note');
      const today = dayKey(new Date());
      const { look } = own;
      label.textContent = look.title || 'Message board';
      el.dataset.board = look.board || '';
      const notes = records.map((/** @type {any} */ x) => x.record).filter((/** @type {any} */ n) => (!n.date || n.date >= today)
        && (look.which !== 'pinned' || n.pinned) && (look.which !== 'me' || (!!state.member && n.extra.to === state.member.grevId))).slice(0, Number(look.count || 3));
      const paper = (/** @type {any} */ n) => PAPERS[look.paper] || n.extra.colour || '#F7D046';
      const from = (/** @type {any} */ n) => { const m = look.from && n.memberId && state.status && state.status.members.find((x) => x.grevId === n.memberId); return m ? h('small', null, `– ${m.name}`) : ''; };
      refill(body, ...(notes.length
        ? look.pins === 'plain' ? notes.map((/** @type {any} */ n) => h('div', { class: 'mini-note', style: { borderColor: paper(n) } }, `${n.pinned ? '📌 ' : ''}${n.extra.voice ? '🎙️ ' : n.extra.drawing ? '🖍️ ' : ''}${n.title} `, from(n)))
          : [h('div', { class: look.pins ? 'pinned-notes taped' : 'pinned-notes' }, ...notes.map((/** @type {any} */ n) => h('div', { class: 'pinned-note', style: { background: paper(n) } }, n.extra.voice ? '🎙️ ' : '', drawingOf(n), wordsOf(n) || (n.extra.voice ? n.title : ''), from(n))))]
        : [h('div', { class: 'medium' }, 'No notes'), h('div', { class: 'small' }, 'Tap to leave one for the family.')]));
    } catch (e) { refill(body, h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  const own = ownLook(load);
  load();
  const timer = setInterval(load, 2 * 60 * 1000);
  return { el, stop: () => clearInterval(timer), choices: NOTES_SHOWN, restyle: own.restyle };
}

/** @param {Record<string, string>} look @returns {Choice[]} */
const WEEK_SHOWN = (look) => [
  TITLE_CHOICE,
  ['show', 'Show', [['', 'A list'], ['one', 'Just the next one, big']]],
  ['ahead', 'How far ahead', [['', 'Two weeks'], ['7', 'A week'], ['31', 'A month'], ['60', 'Two months']]],
  ['kinds', 'What', [['', 'Everything'], ['countdown', 'Birthdays and countdowns'], ['bin', 'Bins'], ['reminder', 'Reminders'], ['plant', 'Plants'], ['parcel', 'Parcels'], ['bill', 'Bills']], 'many'],
  .../** @type {Choice[]} */ (look.show ? [] : [['count', 'How many', [['', 'Four'], ['2', 'Two'], ['8', 'Eight'], ['20', 'Everything']]], ['page', 'Days to go', [['', 'Show'], ['off', 'Hide']]]]),
  ['words', 'Counted in', [['', 'Days'], ['sleeps', 'Sleeps']]],
];
/** @type {Record<string, string>} */
const DUE_ICONS = { countdown: '🎉', bin: '🗑️', reminder: '⏰', plant: '💧', parcel: '📦', bill: '💷' };
/** @type {Record<string, string>} */
const AHEAD = { 7: 'Next week', 31: 'Next month', 60: 'Next two months' };
/** Birthdays and countdowns, plants to water and parcels due this week. @param {() => void} open */
export function weekTile(open) {
  const label = h('div', { class: 'label' }, 'Next two weeks');
  const body = h('div', { class: 'agenda-tile' });
  const load = async () => {
    try {
      const { look } = own;
      const kinds = picked(look, 'kinds');
      label.textContent = look.title || AHEAD[look.ahead] || 'Next two weeks';
      const due = await api.comingUp(Number(look.ahead || 14));
      const items = [...due, ...birthdaysAhead(Number(look.ahead || 14), due.map((/** @type {any} */ x) => x.record))].sort((a, b) => a.days - b.days)
        .filter((/** @type {any} */ x) => !kinds || kinds.includes(x.record.kind));
      const unit = (/** @type {number} */ n) => (look.words ? (n === 1 ? 'sleep' : 'sleeps') : n === 1 ? 'day' : 'days');
      const called = (/** @type {any} */ r) => `${(r.kind !== 'plant' && r.extra.emoji) || DUE_ICONS[r.kind] || '🎉'} ${r.kind === 'plant' ? `Water the ${r.title.toLowerCase()}` : r.title}`;
      /** @param {any} x */
      const line = (x) => {
        const when = x.days === 0 ? 'Today' : x.days === 1 ? (look.words ? '1 sleep' : 'Tomorrow') : x.days < 0 ? 'Overdue' : `${x.days} ${unit(x.days)}`;
        return h('div', { class: 'agenda-line' }, h('span', { class: 'when' }, when), h('span', { class: 'what' }, called(x.record)));
      };
      const first = items.find((/** @type {any} */ x) => x.days > 0);
      if (look.show && items.length) {
        const [x] = items;
        refill(body, h('div', { class: 'big-count' }, page(x.days > 0 ? unit(x.days) : 'It’s', x.days > 0 ? x.days : x.days === 0 ? '🎉' : '!'), h('div', null, h('div', { class: 'medium' }, called(x.record)),
          h('div', { class: 'small' }, x.days > 0 ? dateText(addDays(new Date(), x.days), { weekday: 'long', day: 'numeric', month: 'long' }) : x.days === 0 ? 'Today!' : 'Overdue'))));
        return;
      }
      const lines = items.slice(0, Number(look.count || 4)).map(line);
      refill(body, ...(items.length ? [h('div', { class: 'ring-row' }, first && !look.page ? page(unit(first.days), first.days) : '', h('div', { class: 'agenda-tile' }, ...lines))]
        : [h('div', { class: 'medium' }, 'Nothing due'), h('div', { class: 'small' }, 'Birthdays, plants and parcels show here.')]));
    } catch (e) { refill(body, h('div', { class: 'small' }, /** @type {Error} */ (e).message)); }
  };
  const own = ownLook(load);
  load();
  const timer = setInterval(load, 10 * 60 * 1000);
  return { el: h('button', { class: 'tile wide', onClick: open }, label, body), stop: () => clearInterval(timer), choices: WEEK_SHOWN, restyle: own.restyle };
}
