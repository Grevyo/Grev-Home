// @ts-check
// Times, dates and numbers: buttons to go up and down, or tap the value to type it on a keypad.
import { h, formatTime, dateText, dateOrder } from './ui.js';
import { state } from './main.js';
import { addDays, dayKey, parseDay, sameDay, startOfWeek } from './cal.js';

const two = (/** @type {number} */ n) => String(n).padStart(2, '0');

/**
 * A keypad over everything. `read` turns what was typed into a value, or null while it isn't one.
 * @param {{ title: string, shown: (typed: string) => string, read: (typed: string) => string | null, done: (value: string) => void, full?: number, waits?: boolean, tidy?: (typed: string) => string,
 *   extra?: [string, (typed: string) => string | null][], point?: boolean, beside?: (finish: (value: string) => void) => HTMLElement }} options
 *   full: how many digits it finishes by itself at, unless it waits for another key. extra: more keys that finish it.
 */
export function openKeypad({ title, shown, read, done, full, waits, tidy = (t) => t, extra = [], point, beside }) {
  let typed = '';
  const value = h('div', { class: 'keypad-value' });
  const error = h('div', { class: 'error' });
  const layer = h('div', { class: 'assistant-layer centre keypad-layer' });
  const paint = () => { value.textContent = shown(typed); };
  const finish = (/** @type {string} */ result) => { layer.remove(); done(result); };
  const accept = (/** @type {string | null} */ result) => {
    if (result !== null) { finish(result); return; }
    error.textContent = 'That doesn’t look right.';
    typed = '';
    paint();
  };
  const key = (/** @type {string} */ k) => h('button', { onClick: () => {
    if (typed.length >= (full || 9) || (k === '.' && typed.includes('.'))) return;
    typed = tidy(typed + k);
    error.textContent = '';
    paint();
    if (typed.length === full && !waits) accept(read(typed));
  } }, k);
  layer.addEventListener('click', (e) => { if (e.target === layer) layer.remove(); });
  layer.append(h('div', { class: 'sheet keypad' },
    h('h2', null, title),
    h('div', { class: 'keypad-sides' },
      beside ? beside(finish) : '',
      h('div', { class: 'pinpad' }, value, error,
        h('div', { class: 'grid' }, ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(key),
          point ? key('.') : h('button', { class: 'ghost', 'aria-label': 'Delete', onClick: () => { typed = typed.slice(0, -1); paint(); } }, '⌫'),
          key('0'),
          point ? h('button', { class: 'ghost', 'aria-label': 'Delete', onClick: () => { typed = typed.slice(0, -1); paint(); } }, '⌫')
            : extra.length ? '' : h('button', { class: 'primary', onClick: () => accept(read(typed)) }, '✓')),
        extra.length || point ? h('div', { class: 'row' }, ...(extra.length ? extra : [/** @type {const} */ (['Done', read])]).map(([label, as]) =>
          h('button', { class: 'primary', onClick: () => accept(as(typed)) }, label))) : '')),
    h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'))));
  paint();
  document.body.append(layer);
}

/**
 * The value in the middle, with buttons either side.
 * @param {HTMLElement} value @param {[string, () => void][]} less @param {[string, () => void][]} more @param {(() => void) | false} [clear]
 */
function stepper(value, less, more, clear) {
  const button = (/** @type {[string, () => void]} */ [label, change]) => h('button', { onClick: change }, label);
  return h('div', { class: 'stepper picker' }, ...less.map(button), value, ...more.map(button),
    clear ? h('button', { class: 'ghost clear', 'aria-label': 'Clear', onClick: clear }, '✕') : '');
}

const minutesOf = (/** @type {string} */ time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
/** "7", "07", "073" and "0730" are times. @param {string} typed @param {number} [add] 12 for pm @returns {string | null} */
function readTime(typed, add = 0) {
  const digits = (typed.length === 1 ? `0${typed}` : typed).padEnd(4, '0');
  const hour = Number(digits.slice(0, 2));
  const minute = Number(digits.slice(2));
  const half = state.status?.timeFormat === '12h';
  if (!typed || minute > 59 || hour > (half ? 12 : 23) || (half && !hour)) return null;
  return `${two(half ? (hour % 12) + add : hour)}:${two(minute)}`;
}

/**
 * A time of day, kept as HH:mm.
 * @param {{ title: string, value: string | null, optional?: boolean, small?: boolean, note?: (value: string) => string, onChange: (value: string | null, moved: number | null) => void }} options
 *   small: only a button each way
 *   onChange also says by how many minutes a button moved it, or null when it was typed
 */
export function timeField({ title, value, optional, small, note, onChange }) {
  let now = value || '';
  const shown = h('button', { class: 'typed', onClick: () => openKeypad({
    title, full: 4, waits: state.status?.timeFormat === '12h',
    tidy: (t) => (t.length === 1 && Number(t) > (state.status?.timeFormat === '12h' ? 1 : 2) ? `0${t}` : t), // "7" can only be seven o'clock
    shown: (t) => { const d = t.padEnd(4, '–'); return `${d.slice(0, 2)}:${d.slice(2)}`; },
    read: (t) => readTime(t), done: (v) => set(v, null),
    extra: state.status?.timeFormat === '12h' ? [['am', (t) => readTime(t, 0)], ['pm', (t) => readTime(t, 12)]] : [],
  }) });
  const paint = () => { box.classList.toggle('unset', !now); shown.textContent = now ? formatTime(new Date(2000, 0, 1, 0, minutesOf(now)), state.status?.timeFormat || '24h') + (note ? note(now) : '') : 'Choose a time'; };
  const set = (/** @type {string} */ v, /** @type {number | null} */ moved) => { now = v; paint(); onChange(now || null, moved); };
  const move = (/** @type {number} */ by) => () => {
    const at = ((now ? minutesOf(now) : 720 - by) + by + 1440) % 1440;
    set(`${two(Math.floor(at / 60))}:${two(at % 60)}`, by);
  };
  const box = stepper(shown, small ? [['−', move(-15)]] : [['−1 h', move(-60)], ['−15', move(-15)]], small ? [['+', move(15)]] : [['+15', move(15)], ['+1 h', move(60)]], optional && (() => set('', null)));
  paint();
  return box;
}

/**
 * A number.
 * @param {{ title: string, value: number | null, steps?: number[], min?: number, max?: number, unit?: (n: number) => string, none?: string, decimals?: boolean, onChange: (value: number | null) => void }} options
 *   none: what it says without a number, which it then can be
 */
export function numberField({ title, value, steps = [-1, 1], min = 0, max = 1e6, unit = String, none, decimals, onChange }) {
  let now = value;
  const shown = h('button', { class: 'typed', onClick: () => openKeypad({
    title, point: decimals, shown: (t) => t || '–',
    read: (t) => (t && Number(t) >= min && Number(t) <= max ? t : null), done: (v) => set(Number(v)),
  }) });
  const paint = () => { shown.textContent = now === null ? none || 'Choose' : unit(now); };
  const set = (/** @type {number | null} */ v) => { now = v; paint(); onChange(now); };
  const move = (/** @type {number} */ by) => () => {
    const next = now === null ? (by > 0 ? min : null) : Math.round((now + by) * 100) / 100;
    set(next === null || (next < min && none) ? null : Math.min(max, Math.max(min, next)));
  };
  const button = (/** @type {number} */ by) => /** @type {[string, () => void]} */ ([`${by < 0 ? '−' : '+'}${steps.length > 2 ? Math.abs(by) : ''}`, move(by)]);
  paint();
  return stepper(shown, steps.filter((s) => s < 0).map(button), steps.filter((s) => s > 0).map(button));
}

/** A month to tap a day on. @param {Date} chosen @param {(value: string) => void} finish */
function monthPicker(chosen, finish) {
  let month = new Date(chosen.getFullYear(), chosen.getMonth(), 1);
  const box = h('div', { class: 'month-picker' });
  const paint = () => {
    const move = (/** @type {number} */ by) => () => { month = new Date(month.getFullYear(), month.getMonth() + by, 1); paint(); };
    const first = startOfWeek(month);
    box.replaceChildren(
      h('div', { class: 'row' }, h('button', { onClick: move(-1), 'aria-label': 'Month before' }, '‹'),
        h('b', null, month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })), h('button', { onClick: move(1), 'aria-label': 'Month after' }, '›')),
      h('div', { class: 'month-days' },
        ...['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => h('span', { class: 'muted' }, d)),
        ...Array.from({ length: 42 }, (_, i) => addDays(first, i)).map((d) => h('button', {
          class: [d.getMonth() === month.getMonth() ? '' : 'other', sameDay(d, chosen) ? 'on' : '', sameDay(d, new Date()) ? 'today' : ''].join(' '),
          onClick: () => finish(dayKey(d)),
        }, String(d.getDate())))));
  };
  paint();
  return box;
}

/** Digits in the order dates are written, e.g. "31122026" or "3112" for this year. @param {string} typed @returns {string | null} */
function readDate(typed) {
  const order = dateOrder();
  const yearFirst = order[0] === 'year' && typed.length > 4;
  const year = typed.length > 4 ? (yearFirst ? typed.slice(0, 4) : typed.slice(4)) : String(new Date().getFullYear());
  const rest = yearFirst ? typed.slice(4) : typed.slice(0, 4);
  const [first, second] = [rest.slice(0, 2), rest.slice(2)];
  const [month, day] = order.indexOf('month') < order.indexOf('day') ? [first, second] : [second, first];
  const key = `${year}-${month}-${day}`;
  return (typed.length === 4 || typed.length === 8) && dayKey(new Date(Number(year), Number(month) - 1, Number(day))) === key ? key : null;
}

/**
 * A date, kept as yyyy-MM-dd.
 * @param {{ title: string, value: string | null, optional?: boolean, max?: string, onChange: (value: string | null) => void }} options
 * @returns {{ el: HTMLElement, set: (value: string | null) => void }}
 */
export function dateField({ title, value, optional, max, onChange }) {
  let now = value || '';
  const order = dateOrder();
  const shown = h('button', { class: 'typed', onClick: () => openKeypad({
    title, full: 8,
    shown: (t) => {
      let used = 0;
      return order.map((part) => { const size = part === 'year' ? 4 : 2; used += size; return t.slice(used - size, used) || { day: 'dd', month: 'mm', year: 'yyyy' }[part]; }).join(' / ');
    },
    read: (t) => { const v = readDate(t); return v && max && v > max ? null : v; }, done: (v) => change(v),
    beside: (finish) => monthPicker(now ? parseDay(now) : new Date(), (v) => { if (!max || v <= max) finish(v); }),
  }) });
  const paint = () => { el.classList.toggle('unset', !now); shown.textContent = now ? dateText(parseDay(now), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) : 'Choose a date'; };
  const change = (/** @type {string} */ v) => { now = v; paint(); onChange(now || null); };
  const move = (/** @type {number} */ by) => () => {
    const next = dayKey(now ? addDays(parseDay(now), by) : new Date());
    if (!max || next <= max) change(next);
  };
  const el = stepper(shown, [['‹', move(-1)]], [['›', move(1)]], optional && (() => change('')));
  paint();
  return { el, set: (v) => { now = v || ''; paint(); } };
}
