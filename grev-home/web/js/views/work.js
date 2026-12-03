// @ts-check
// Account settings → Work: someone's usual hours and the days they work, which show on the calendar by themselves.
import { api } from '../api.js';
import { h, toast, formatTime } from '../ui.js';
import { state } from '../main.js';
import { addDays, dayKey, eventStart, loadEvents, parseDay, startOfDay, timeLabel } from '../cal.js';

/**
 * @typedef {{ start: string, end: string, kind: 'none' | 'weekly' | 'rotating', days: number[] | null, on: number, off: number, first: string | null }} Work
 */

/** "22:00" on a day. @param {Date} day @param {string} time */
export function timeOn(day, time) {
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes);
}

/** How long a shift lasts; one that ends at or before its start ends the next day. @param {Work} work */
export function shiftMinutes(work) {
  const at = (/** @type {string} */ t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  return ((at(work.end) - at(work.start) + 1439) % 1440) + 1;
}

/** @param {import('../main.js').Member} me @param {(work: Work | null) => void} save */
export function workCard(me, save) {
  const format = state.status ? state.status.timeFormat : '24h';
  /** @type {Work} */
  const work = { start: '09:00', end: '17:00', kind: 'none', ...me.work, days: (me.work && me.work.days) || [1, 2, 3, 4, 5],
    on: (me.work && me.work.on) || 2, off: (me.work && me.work.off) || 4, first: (me.work && me.work.first) || dayKey(new Date()) };
  const form = h('div', { class: 'editor' });
  const next = h('p', { class: 'muted' });

  /** @param {string} label @param {boolean} on @param {() => void} pick */
  const choice = (label, on, pick) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); paint(); } }, label);
  /** @param {string} text @param {[string, () => void][]} less @param {[string, () => void][]} more */
  const stepper = (text, less, more) => {
    const button = (/** @type {[string, () => void]} */ [label, change]) => h('button', { onClick: () => { change(); paint(); } }, label);
    return h('div', { class: 'stepper' }, ...less.map(button), h('span', { class: 'time' }, text), ...more.map(button));
  };
  /** @param {'start' | 'end'} which */
  const hours = (which) => {
    const move = (/** @type {number} */ minutes) => () => {
      const at = (Number(work[which].slice(0, 2)) * 60 + Number(work[which].slice(3)) + minutes + 1440) % 1440;
      work[which] = `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;
    };
    return stepper(formatTime(timeOn(new Date(), work[which]), format) + (which === 'end' && work.end <= work.start ? ' (next day)' : ''),
      [['−1 h', move(-60)], ['−15', move(-15)]], [['+15', move(15)], ['+1 h', move(60)]]);
  };

  const paint = () => {
    const days = /** @type {number[]} */ (work.days);
    const first = parseDay(/** @type {string} */ (work.first));
    const moveFirst = (/** @type {number} */ n) => () => { work.first = dayKey(addDays(first, n)); };
    form.replaceChildren(
      h('label', null, 'Usual start'), hours('start'),
      h('label', null, 'Usual finish'), hours('end'),
      h('label', null, 'Days'),
      h('div', { class: 'choices' },
        choice('Same days each week', work.kind === 'weekly', () => { work.kind = 'weekly'; }),
        choice('Rotating', work.kind === 'rotating', () => { work.kind = 'rotating'; }),
        choice('No set days', work.kind === 'none', () => { work.kind = 'none'; })),
      work.kind === 'weekly' ? h('div', { class: 'choices' }, ...[1, 2, 3, 4, 5, 6, 0].map((d) =>
        choice(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d], days.includes(d), () => { work.days = days.includes(d) ? days.filter((x) => x !== d) : [...days, d]; }))) : '',
      ...(work.kind === 'rotating' ? [
        stepper(`${work.on} on`, [['−', () => { work.on = Math.max(1, work.on - 1); }]], [['+', () => { work.on = Math.min(31, work.on + 1); }]]),
        stepper(`${work.off} off`, [['−', () => { work.off = Math.max(1, work.off - 1); }]], [['+', () => { work.off = Math.min(31, work.off + 1); }]]),
        h('label', null, 'First shift'),
        stepper(first.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), [['‹', moveFirst(-1)]], [['›', moveFirst(1)]]),
        h('p', { class: 'muted' }, '2 on and 4 off moves back a day each week: Monday and Tuesday, then Sunday and Monday, then Saturday and Sunday.'),
      ] : []),
      next,
      h('div', { class: 'row' },
        me.work ? h('button', { class: 'danger', onClick: () => save(null) }, 'Remove') : '',
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: () => { if (work.kind === 'weekly' && !days.length) toast('Choose the days.'); else save(work); } }, 'Save work hours')));
  };
  paint();

  if (me.work) {
    const today = startOfDay(new Date());
    loadEvents(today, addDays(today, 28)).then((events) => {
      const shifts = events.filter((e) => e.shift && e.memberId === me.grevId && eventStart(e) >= today).slice(0, 6);
      if (shifts.length) next.textContent = `Next: ${shifts.map((e) => `${eventStart(e).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} ${timeLabel(e, format)}`).join(', ')}`;
    }, () => {});
  }
  return h('div', { class: 'card' }, h('h2', null, 'Work'),
    h('p', { class: 'muted' }, 'Your shifts show on the calendar by themselves. These hours are also filled in when you add an extra shift.'), form);
}
