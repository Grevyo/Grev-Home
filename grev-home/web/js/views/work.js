// @ts-check
// Account settings → Routines: when someone works or is at school, which shows on the calendar by itself.
// Days with different hours (finishing earlier on Fridays) are more sets of hours on top of the first.
import { h, toast, dateText } from '../ui.js';
import { dateField, numberField, timeField } from '../pickers.js';
import { state } from '../main.js';
import { addDays, dayKey, eventStart, loadEvents, startOfDay, timeLabel } from '../cal.js';

/**
 * @typedef {{ start: string, end: string, kind: 'none' | 'weekly' | 'rotating', days: number[] | null, on: number, off: number, first: string | null }} Hours
 * @typedef {Hours & { more?: Hours[] | null }} Work
 */

const MAX_HOURS = 7;

/** "22:00" on a day. @param {Date} day @param {string} time */
export function timeOn(day, time) {
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes);
}

/** How long a shift lasts; one that ends at or before its start ends the next day. @param {Hours} work */
export function shiftMinutes(work) {
  const at = (/** @type {string} */ t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  return ((at(work.end) - at(work.start) + 1439) % 1440) + 1;
}

/** Every set of hours someone has. @param {Work} work @returns {Hours[]} */
export function allHours(work) { return [work, ...(work.more || [])]; }

/** The hours someone usually has on that day of the week, or their main ones. @param {Work} work @param {Date} day */
export function hoursOn(work, day) {
  return allHours(work).find((w) => w.kind === 'weekly' && (w.days || []).includes(day.getDay())) || work;
}

/** Whose routines an admin is looking at. */
let chosen = '';
/** @type {['work' | 'school', string, string][]} */
const ROUTINES = [['work', '💼', 'Works'], ['school', '🏫', 'Goes to school']];

/** An admin can set everyone's, for children who don't do it themselves.
 * @param {import('../main.js').Member} me @param {(id: string, routine: 'work' | 'school', times: Work | null) => void} save */
export function routinesCard(me, save) {
  const people = me.isAdmin && state.status ? state.status.members : [me];
  const card = h('div', { class: 'card' });
  /** Turned on, and not saved yet. @type {string[]} */
  let started = [];
  const paint = () => {
    const person = people.find((m) => m.grevId === chosen) || me;
    const on = (/** @type {'work' | 'school'} */ id) => !!person[id] || started.includes(id);
    card.replaceChildren(h('h2', null, 'Routines'),
      h('p', { class: 'muted' }, 'These times show on the calendar by themselves.'),
      people.length > 1 ? h('div', { class: 'choices' }, ...people.map((m) => h('button', { class: m === person ? 'choice on' : 'choice', onClick: () => { chosen = m.grevId; started = []; paint(); } },
        h('span', { class: 'dot', style: { background: m.colour } }), m.name))) : '',
      h('div', { class: 'choices' }, ...ROUTINES.map(([id, icon, name]) => h('button', { class: on(id) ? 'choice on' : 'choice', onClick: () => {
        if (person[id]) { save(person.grevId, id, null); return; }
        started = started.includes(id) ? started.filter((x) => x !== id) : [...started, id];
        paint();
      } }, `${on(id) ? '✓ ' : ''}${icon} ${name}`))),
      ...ROUTINES.filter(([id]) => on(id)).map(([id, icon]) => h('div', { class: 'routine' }, h('h3', null, `${icon} ${id === 'work' ? 'Work' : 'School'}`),
        hoursForm(person, id, (times) => save(person.grevId, id, times)))));
  };
  paint();
  return card;
}

/** @param {import('../main.js').Member} me @param {'work' | 'school'} routine @param {(times: Work) => void} save */
function hoursForm(me, routine, save) {
  const school = routine === 'school';
  const saved = me[routine];
  const format = state.status ? state.status.timeFormat : '24h';
  /** @param {Partial<Hours>} [from] @returns {Hours} */
  const fill = (from = {}) => ({ start: from.start || (school ? '08:45' : '09:00'), end: from.end || (school ? '15:15' : '17:00'), kind: from.kind || 'weekly', days: from.days || [1, 2, 3, 4, 5],
    on: from.on || 2, off: from.off || 4, first: from.first || dayKey(new Date()) });
  const sets = saved ? allHours(saved).map(fill) : [fill()];
  const form = h('div', { class: 'editor' });
  const next = h('p', { class: 'muted' });

  /** @param {string} label @param {boolean} on @param {() => void} pick */
  const choice = (label, on, pick) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); paint(); } }, label);
  /** @param {Hours} work @param {'start' | 'end'} which */
  const hours = (work, which) => {
    return timeField({ title: which === 'start' ? 'Start' : 'Finish', value: work[which],
      note: (v) => (which === 'end' && v <= work.start ? ' (next day)' : ''), onChange: (v) => { work[which] = v || work[which]; paint(); } });
  };
  /** A day has one set of hours: choosing it here takes it from the others. @param {Hours} work @param {number} day */
  const pickDay = (work, day) => {
    const had = (work.days || []).includes(day);
    for (const w of sets) if (w === work || w.kind === 'weekly') w.days = (w.days || []).filter((d) => d !== day);
    if (!had) work.days = [...(work.days || []), day];
  };

  /** @param {Hours} work @param {number} index */
  const setOf = (work, index) => {
    const days = work.days || [];
    return h('div', { class: index ? 'editor more-hours' : 'editor' },
      index ? h('div', { class: 'row' }, h('h3', null, 'Different hours'), h('span', { class: 'spacer' }),
        h('button', { onClick: () => { sets.splice(index, 1); paint(); } }, 'Remove')) : '',
      h('div', { class: 'times' },
        h('div', null, h('label', null, 'Start'), hours(work, 'start')),
        h('div', null, h('label', null, 'Finish'), hours(work, 'end'))),
      h('label', null, 'Days'),
      school ? '' : h('div', { class: 'choices' },
        choice('Same days each week', work.kind === 'weekly', () => {
          work.kind = 'weekly';
          const taken = sets.flatMap((w) => (w !== work && w.kind === 'weekly' ? w.days || [] : []));
          work.days = days.filter((d) => !taken.includes(d));
        }),
        choice('Rotating', work.kind === 'rotating', () => { work.kind = 'rotating'; }),
        index ? '' : choice('No set days', work.kind === 'none', () => { work.kind = 'none'; })),
      work.kind === 'weekly' ? h('div', { class: 'choices' }, ...[1, 2, 3, 4, 5, 6, 0].map((d) =>
        choice(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d], days.includes(d), () => pickDay(work, d)))) : '',
      ...(work.kind === 'rotating' ? [
        numberField({ title: 'Days on', value: work.on, min: 1, max: 31, unit: (n) => `${n} on`, onChange: (n) => { work.on = n || 1; } }),
        numberField({ title: 'Days off', value: work.off, min: 1, max: 31, unit: (n) => `${n} off`, onChange: (n) => { work.off = n || 1; } }),
        h('label', null, 'First shift'),
        dateField({ title: 'First shift', value: work.first, onChange: (v) => { work.first = v; } }).el,
        h('p', { class: 'muted' }, '2 on and 4 off moves back a day each week: Monday and Tuesday, then Sunday and Monday, then Saturday and Sunday.'),
      ] : []));
  };

  const paint = () => form.replaceChildren(
    ...sets.map(setOf),
    sets.length < MAX_HOURS && sets[0].kind !== 'none' ? h('div', { class: 'row' },
      h('button', { onClick: () => { sets.push({ ...fill(sets[0]), kind: 'weekly', days: [] }); paint(); } }, '+ Different hours on some days')) : '',
    next,
    h('div', { class: 'row' },
      h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onClick: () => {
        if (sets.some((w) => w.kind === 'weekly' && !(w.days || []).length)) toast('Choose the days.');
        else save({ ...sets[0], more: sets.slice(1) });
      } }, school ? 'Save school times' : 'Save work times')));
  paint();

  if (saved) {
    const today = startOfDay(new Date());
    loadEvents(today, addDays(today, 28)).then((events) => {
      const shifts = events.filter((e) => e.shift && e.eventId.startsWith('school:') === school && e.memberId === me.grevId && eventStart(e) >= today).slice(0, 6);
      if (shifts.length) next.textContent = `Next: ${shifts.map((e) => `${dateText(eventStart(e), { weekday: 'short', day: 'numeric', month: 'short' })} ${timeLabel(e, format)}`).join(', ')}`;
    }, () => {});
  }
  return h('div', { class: 'editor' }, school ? h('p', { class: 'muted' }, 'Holidays and days off, on the School page, are left out.') : '', form);
}
