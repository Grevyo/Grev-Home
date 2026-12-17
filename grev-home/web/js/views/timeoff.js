// @ts-check
// Time off: marking several work and school days, or several people, at once; and how much annual leave everyone has left.
import { api } from '../api.js';
import { h, toast, closeOverlay, dateText } from '../ui.js';
import { state } from '../main.js';
import { dateField, numberField } from '../pickers.js';
import { ABSENCES, atSchool, addDays, dayKey, eventStart, loadEvents, parseDay } from '../cal.js';

/** @typedef {{ memberId: string, days: number, month: number, bank: boolean, taken: number, booked: number, left: number, until: string }} Leave */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const days = (/** @type {number} */ n) => `${n} day${n === 1 ? '' : 's'}`;
const nice = (/** @type {string} */ key) => dateText(parseDay(key), { weekday: 'short', day: 'numeric', month: 'short' });

/** "12 of 28 days left until 31 Mar". @param {Leave} l */
export const leaveText = (l) => `${l.left < 0 ? `${days(-l.left)} over ${l.days}` : `${l.left} of ${days(l.days)} left`} until ${dateText(parseDay(l.until), { day: 'numeric', month: 'short' })}`;

/**
 * The Time off window.
 * @param {{ from: string, people?: string[], why?: string }} start
 * @param {() => void} done - when something changed
 */
export function openTimeOff(start, done) {
  const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
  const members = (state.status?.members || []).filter((m) => m.work || m.school);
  const draft = { from: start.from, to: start.from, why: start.why || 'leave', asBank: true,
    people: (start.people || (state.member ? [state.member.grevId] : members.length === 1 ? [members[0].grevId] : [])).filter((id) => members.some((m) => m.grevId === id)) };
  /** @type {Record<string, string>} */
  let holidays = {};
  /** @type {Leave[]} */
  let leave = [];
  const form = h('div', { class: 'editor' });
  const about = h('div');
  let counting = 0;

  /** Bank holidays in those days, to mark as that instead of using up leave. */
  const bankDays = () => Object.keys(holidays).filter((d) => d >= draft.from && d <= draft.to);

  /** What it will change, for each person. */
  const count = async () => {
    const turn = ++counting;
    if (!draft.people.length) { about.replaceChildren(); return; }
    try {
      const events = await loadEvents(parseDay(draft.from), addDays(parseDay(draft.to), 1));
      if (turn !== counting) return;
      const within = events.filter((e) => e.shift && !e.was && !(e.absences || []).length && dayKey(eventStart(e)) >= draft.from && dayKey(eventStart(e)) <= draft.to);
      about.replaceChildren(...members.filter((m) => draft.people.includes(m.grevId)).map((m) => {
        const mine = within.filter((e) => e.memberId === m.grevId);
        const work = new Set(mine.filter((e) => !atSchool(e)).map((e) => dayKey(eventStart(e))));
        const school = new Set(mine.filter(atSchool).map((e) => dayKey(eventStart(e))));
        const what = [work.size ? `${days(work.size)} of work` : '', school.size ? `${days(school.size)} of school` : ''].filter(Boolean).join(' and ');
        const l = leave.find((x) => x.memberId === m.grevId);
        const bank = draft.why === 'leave' && draft.asBank ? bankDays().filter((d) => work.has(d)).length : 0;
        const uses = draft.why === 'leave' ? work.size - (l && l.bank ? 0 : bank) : draft.why === 'bank' && l && l.bank ? work.size : 0;
        return h('p', { class: l && l.left - uses < 0 && uses ? 'error-text' : 'muted' }, h('span', { class: 'dot', style: { background: m.colour } }),
          ` ${m.name}: ${what || 'nothing to mark on those days'}${l && uses && draft.to <= l.until ? `. ${l.left - uses < 0 ? `${days(uses - l.left)} more than there is left` : `${days(l.left - uses)} of leave left after this`}` : ''}`);
      }));
    } catch { /* it can still be saved */ }
  };

  const paint = () => {
    const choice = (/** @type {string} */ label, /** @type {boolean} */ on, /** @type {() => void} */ pick, /** @type {string} */ colour = '') =>
      h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); paint(); } }, colour ? h('span', { class: 'dot', style: { background: colour } }) : '', label);
    const pupils = draft.people.length > 0 && draft.people.every((id) => !members.find((m) => m.grevId === id)?.work);
    const banks = draft.why === 'leave' ? bankDays() : [];
    const from = dateField({ title: 'First day', value: draft.from, onChange: (v) => { if (!v) return; draft.from = v; if (draft.to < v) draft.to = v; paint(); } });
    const to = dateField({ title: 'Last day', value: draft.to, onChange: (v) => { if (!v) return; draft.to = v; if (draft.from > v) draft.from = v; paint(); } });
    form.replaceChildren(
      h('label', null, 'Who'), h('div', { class: 'choices' },
        members.length > 1 ? choice('Everyone', draft.people.length === members.length, () => { draft.people = draft.people.length === members.length ? [] : members.map((m) => m.grevId); }) : '',
        ...members.map((m) => choice(m.name, draft.people.includes(m.grevId), () => { draft.people = draft.people.includes(m.grevId) ? draft.people.filter((x) => x !== m.grevId) : [...draft.people, m.grevId]; }, m.colour))),
      h('div', { class: 'times' }, h('div', null, h('label', null, 'First day'), from.el), h('div', null, h('label', null, 'Last day'), to.el)),
      h('label', null, 'Why'), h('div', { class: 'choices' }, ...['leave', 'bank', 'sick', 'cant'].map((why) =>
        choice(why === 'leave' && pupils ? '🏖️ Booked holiday' : ABSENCES[why].join(' '), draft.why === why, () => { draft.why = why; }))),
      banks.length ? h('div', { class: 'choices' }, choice(`${draft.asBank ? '✓ ' : ''}🏦 Mark ${banks.slice(0, 3).map((d) => `${nice(d)} (${holidays[d]})`).join(', ')}${banks.length > 3 ? ` and ${banks.length - 3} more` : ''} as a bank holiday instead`, draft.asBank, () => { draft.asBank = !draft.asBank; })) : '',
      about);
    count();
  };

  /** @param {string | null} why */
  const save = async (why) => {
    if (!draft.people.length) { toast('Choose who it’s for.'); return; }
    try {
      const { changed } = await api.timeOff({ from: draft.from, to: draft.to, people: draft.people, why, bankDays: why === 'leave' && draft.asBank ? bankDays() : [] });
      if (!changed) { toast(why ? 'There was nothing to mark on those days.' : 'No leave or bank holidays are marked on those days.'); return; }
      toast(why ? `${days(changed)} marked` : `${days(changed)} back on`);
      closeOverlay();
      done();
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  };

  overlay.replaceChildren(h('div', { class: 'sheet' }, h('h2', null, '🏖️ Time off'),
    members.length ? form : h('p', { class: 'muted' }, 'Add someone’s work or school times first, in their account settings → Work and school.'),
    h('div', { class: 'row actions' },
      h('button', { class: 'ghost', onClick: closeOverlay }, 'Cancel'),
      members.length ? h('button', { onClick: () => save(null) }, 'Clear time off') : '',
      h('span', { class: 'spacer' }),
      members.length ? h('button', { class: 'primary', onClick: () => save(draft.why) }, 'Mark these days') : '')));
  if (!members.length) return;
  paint();
  Promise.all([api.bankHolidays().catch(() => ({ days: {} })), api.leave().catch(() => [])]).then(([b, l]) => { holidays = b.days; leave = l; paint(); });
}

/** Account settings → Work and school: what everyone who works gets, has had and has left. An admin sees the whole family. @param {import('../main.js').Member} me */
export function leaveCard(me) {
  const card = h('div', { class: 'card' });
  let editing = '';
  const load = async () => {
    const people = (me.isAdmin && state.status ? state.status.members : [me]).filter((m) => m.work);
    card.hidden = !people.length;
    if (!people.length) return;
    /** @type {Leave[]} */
    let all = [];
    try { all = await api.leave(); } catch (e) { toast(/** @type {Error} */ (e).message); }
    const save = async (/** @type {string} */ id, /** @type {{ days: number | null, month?: number, bank?: boolean }} */ body) => {
      try { await api.setLeave(id, body); toast('Saved'); editing = ''; } catch (e) { toast(/** @type {Error} */ (e).message); }
      load();
    };
    card.replaceChildren(h('h2', null, 'Annual leave'),
      h('p', { class: 'muted' }, 'Counted from the work days marked as annual leave on the calendar.'),
      ...people.map((m) => {
        const l = all.find((x) => x.memberId === m.grevId);
        return m.grevId === editing ? editor(m, l, (body) => save(m.grevId, body), () => { editing = ''; load(); }) : h('div', { class: 'list-item' },
          h('span', { class: 'dot', style: { background: m.colour } }),
          h('span', { style: { flex: '1' } }, h('b', null, m.name), h('div', { class: l && l.left < 0 ? 'error-text' : 'muted' }, l ? `${leaveText(l)} · ${l.taken} taken, ${l.booked} booked` : 'Not counted yet')),
          h('button', { onClick: () => { editing = m.grevId; load(); } }, l ? 'Change' : 'Set up'));
      }),
      h('div', { class: 'row actions' }, h('span', { class: 'spacer' }),
        h('button', { onClick: () => openTimeOff({ from: dayKey(new Date()), people: [me.grevId] }, load) }, '🏖️ Book time off')));
  };
  load();
  return card;
}

/** @param {import('../main.js').Member} m @param {Leave | undefined} l @param {(body: { days: number | null, month?: number, bank?: boolean }) => void} save @param {() => void} cancel */
function editor(m, l, save, cancel) {
  const draft = { days: l ? l.days : 28, month: l ? l.month : 1, bank: l ? l.bank : false };
  const form = h('div', { class: 'editor' });
  const paint = () => form.replaceChildren(h('h3', null, m.name),
    h('label', null, 'Days a year'), numberField({ title: 'Days a year', value: draft.days, min: 0.5, max: 366, decimals: true, unit: days, onChange: (n) => { draft.days = n || draft.days; } }),
    h('label', null, 'The leave year starts in'), h('div', { class: 'choices' }, ...MONTHS.map((name, i) =>
      h('button', { class: draft.month === i + 1 ? 'choice on' : 'choice', onClick: () => { draft.month = i + 1; paint(); } }, name))),
    h('label', null, 'Bank holidays off'), h('div', { class: 'choices' }, ...[[false, 'Are extra'], [true, 'Come out of these days']].map(([id, label]) =>
      h('button', { class: draft.bank === id ? 'choice on' : 'choice', onClick: () => { draft.bank = !!id; paint(); } }, String(label)))),
    h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: cancel }, 'Cancel'),
      l ? h('button', { onClick: () => save({ days: null }) }, 'Stop counting') : '', h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onClick: () => save(draft) }, 'Save')));
  paint();
  return form;
}
