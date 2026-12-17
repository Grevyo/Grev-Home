// @ts-check
// School: each child's homework (tap to tick it off), packed lunch or school dinner on each weekday, and the
// holidays and INSET days. Today and the lock screen use these, so bags and lunches aren't asked for on days off.
import { api } from '../api.js';
import { h, toast, avatar, textField, openKeyboard } from '../ui.js';
import { photoImport, tickList } from '../photo-import.js';
import { dateField } from '../pickers.js';
import { state } from '../main.js';
import { celebrate } from './routines.js';
import { confirmSheet } from './files.js';

const SUBJECT_ICONS = /** @type {Record<string, string>} */ ({
  Reading: '📖', Spelling: '🔤', Maths: '➗', English: '✏️', Science: '🔬', Topic: '🌍', Project: '🎨', Other: '📝',
});
const LUNCH = /** @type {Record<string, [string, string]>} */ ({ packed: ['🥪', 'Packed'], school: ['🍽️', 'School'], home: ['🏠', 'Home'] });
const LUNCH_ORDER = [null, 'packed', 'school', 'home'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const BREAK_NAMES = ['Half term', 'INSET day', 'Christmas holidays', 'Easter holidays', 'Summer holidays', 'Bank holiday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** @param {Date} d */
const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** @param {string} day */
const parse = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d); };
/** @param {string} day */
const daysAway = (day) => Math.round((parse(day).getTime() - parse(key(new Date())).getTime()) / 86400000);
/** "Today", "Tomorrow", "Friday", "Mon 3 Nov", or "2 days late". @param {string} day */
function dueLabel(day) {
  const n = daysAway(day);
  if (n < 0) return n === -1 ? 'Late (yesterday)' : `${-n} days late`;
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  const d = parse(day);
  return n < 7 ? DAY_NAMES[d.getDay()] : `${DAY_NAMES[d.getDay()].slice(0, 3)} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
/** "26 Oct", or "26 to 30 Oct". @param {{ from: string, to: string }} b */
function breakDates(b) {
  const f = parse(b.from); const t = parse(b.to);
  if (b.from === b.to) return `${DAY_NAMES[f.getDay()].slice(0, 3)} ${f.getDate()} ${MONTHS[f.getMonth()]}`;
  return f.getMonth() === t.getMonth() ? `${f.getDate()} to ${t.getDate()} ${MONTHS[t.getMonth()]}` : `${f.getDate()} ${MONTHS[f.getMonth()]} to ${t.getDate()} ${MONTHS[t.getMonth()]}`;
}
/** The next given weekday (1 Monday … 5 Friday) after today. @param {number} weekday */
function next(weekday) { const d = new Date(); do d.setDate(d.getDate() + 1); while (d.getDay() !== weekday); return key(d); }

/** @param {HTMLElement} root */
export function renderSchool(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  /** @type {{ homework: any[], lunches: { memberId: string, day: number, lunch: string }[], breaks: any[], menu: { date: string, food: string }[], subjects: string[] } | null} */
  let data = null;
  let stopped = false;
  const body = h('div', { class: 'school-body' });
  // The children: members who aren't admins. A household of only grown-ups sees everyone.
  const kids = () => { const k = status.members.filter((m) => m.role === 'child'); return k.length ? k : status.members; };

  async function load() {
    try { data = await api.school(); } catch (e) { toast(/** @type {Error} */ (e).message); }
    if (!stopped) paint();
  }

  /** @param {any} hw */
  async function toggle(hw) {
    try {
      await api.homeworkDone(hw.id, !hw.done);
      if (!hw.done) { celebrate(); toast(`Well done! ${hw.title} is done 🎉`); }
    } catch (e) { toast(/** @type {Error} */ (e).message); }
    await load();
  }

  /** @param {string} memberId @param {number} day */
  async function cycleLunch(memberId, day) {
    if (!data) return;
    const now = data.lunches.find((l) => l.memberId === memberId && l.day === day);
    const nextLunch = LUNCH_ORDER[(LUNCH_ORDER.indexOf(now ? now.lunch : null) + 1) % LUNCH_ORDER.length];
    try { data.lunches = await api.setLunch(memberId, day, nextLunch); } catch (e) { toast(/** @type {Error} */ (e).message); }
    paint();
  }

  /** @param {any} m */
  function childColumn(m) {
    if (!data) return h('div');
    const mine = data.homework.filter((x) => x.memberId === m.grevId);
    const todo = mine.filter((x) => !x.done);
    const done = mine.filter((x) => x.done);
    const row = (/** @type {any} */ hw) => {
      const n = daysAway(hw.due);
      return h('div', { class: `homework-row${hw.done ? ' done' : ''}${!hw.done && n < 0 ? ' late' : ''}${!hw.done && n <= 1 && n >= 0 ? ' soon' : ''}` },
        h('button', { class: 'homework-main', onClick: () => toggle(hw) },
          h('span', { class: 'homework-tick' }, hw.done ? '✅' : '⬜'),
          h('span', { class: 'homework-icon' }, SUBJECT_ICONS[hw.subject] || '📝'),
          h('span', { class: 'homework-text' }, h('span', { class: 'medium' }, hw.title), h('span', { class: 'small muted' }, `${hw.subject} · ${hw.done ? 'Done' : dueLabel(hw.due)}`))),
        h('button', { class: 'ghost homework-remove', title: 'Remove', onClick: () => confirmSheet('Remove this homework?', hw.title, 'Remove', async () => {
          try { await api.removeHomework(hw.id); } catch (e) { toast(/** @type {Error} */ (e).message); }
          await load();
        }) }, '🗑️'));
    };
    return h('div', { class: 'card school-child', style: { borderTop: `6px solid ${m.colour}` } },
      h('div', { class: 'row' }, avatar(m), h('h2', { style: { flex: '1' } }, m.name),
        h('button', { onClick: () => addHomework(m.grevId) }, '+ Homework')),
      todo.length ? h('div', { class: 'homework-list' }, ...todo.map(row)) : h('p', { class: 'muted' }, 'No homework to do. 🎉'),
      done.length ? h('div', { class: 'homework-list' }, ...done.map(row)) : null,
      h('div', { class: 'small muted' }, 'Lunch each day (tap to change)'),
      h('div', { class: 'lunch-week' }, ...WEEKDAYS.map((name, i) => {
        const l = data ? data.lunches.find((x) => x.memberId === m.grevId && x.day === i + 1) : null;
        const [icon, label] = l ? LUNCH[l.lunch] : ['–', 'Not set'];
        return h('button', { class: l ? `lunch-day ${l.lunch}` : 'lunch-day', onClick: () => cycleLunch(m.grevId, i + 1) },
          h('span', { class: 'small' }, name), h('span', { class: 'lunch-icon' }, icon), h('span', { class: 'small' }, label));
      })));
  }

  function paint() {
    if (!data) { body.replaceChildren(h('p', { class: 'muted' }, 'Loading…')); return; }
    const today = key(new Date());
    const now = data.breaks.find((b) => b.from <= today && b.to >= today);
    const upcoming = data.breaks.filter((b) => b.from > today);
    body.replaceChildren(...[
      now ? h('div', { class: 'school-banner' }, h('span', { class: 'school-banner-icon' }, '🏖️'),
        h('div', null, h('div', { class: 'medium' }, `${now.title}: no school`), h('div', { class: 'small' }, `Back after ${breakDates(now)}`))) : null,
      h('div', { class: 'school-children' }, ...kids().map(childColumn)),
      menuCard(),
      h('div', { class: 'card' },
        h('div', { class: 'row' }, h('h2', { style: { flex: '1' } }, '🏖️ Holidays and days off'), h('button', { onClick: addBreak }, '+ Add')),
        !now && !upcoming.length ? h('p', { class: 'muted' }, 'Add half terms, holidays and INSET days. On those days Today won\'t ask for school bags or packed lunches.') : null,
        ...[...(now ? [now] : []), ...upcoming].map((b) => h('div', { class: 'break-row' },
          h('span', { class: 'medium', style: { flex: '1' } }, b.title), h('span', { class: 'muted' }, breakDates(b)),
          h('button', { class: 'ghost', title: 'Remove', onClick: () => confirmSheet('Remove this holiday?', `${b.title}, ${breakDates(b)}`, 'Remove', async () => {
            try { await api.removeBreak(b.id); } catch (e) { toast(/** @type {Error} */ (e).message); }
            await load();
          }) }, '🗑️')))),
    ].filter((x) => x !== null));
  }

  /** What school is giving for lunch: from a photo of the menu, or typed in a day at a time. */
  function menuCard() {
    const menu = data ? data.menu : [];
    const off = (/** @type {string} */ day) => (data ? data.breaks.some((b) => b.from <= day && b.to >= day) : false);
    /** @type {string[]} the next five school days */
    const days = [];
    for (let d = new Date(), n = 0; days.length < 5 && n < 30; d.setDate(d.getDate() + 1), n++) if (d.getDay() % 6 && !off(key(d))) days.push(key(d));
    const later = menu.filter((m) => m.date > (days[4] || '')).length;
    const change = (/** @type {string} */ day, /** @type {string} */ food) => openKeyboard({ title: `Lunch: ${dueLabel(day)}`, value: food, maxLength: 160, onDone: async (text) => {
      try { await api.setSchoolMenu([{ date: day, food: text.trim() || null }]); } catch (e) { toast(/** @type {Error} */ (e).message); }
      await load();
    } });
    return h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h2', { style: { flex: '1' } }, '🍽️ School lunch menu'), h('button', { onClick: menuPhoto }, '📷 From a photo')),
      h('div', { class: 'school-menu' }, ...days.map((day) => {
        const food = (menu.find((m) => m.date === day) || { food: '' }).food;
        return h('button', { class: 'break-row', onClick: () => change(day, food) }, h('span', { class: 'medium' }, dueLabel(day)), h('span', { class: food ? '' : 'muted' }, food || 'Tap to add'));
      })),
      later ? h('p', { class: 'small muted' }, `And ${later} more day${later === 1 ? '' : 's'} after that.`) : null);
  }

  function menuPhoto() {
    photoImport({ kind: 'menu', title: '🍽️ School lunch menu', intro: 'Scan this, then take a photo of the school’s menu. Grev Home reads what’s for lunch each day for you to check.',
      ready: (found, show, close, again) => {
        const footer = (/** @type {HTMLElement[]} */ ...more) => h('div', { class: 'row' }, h('span', { class: 'spacer' }), ...more);
        const menu = found.menu || [];
        if (!menu.length) {
          show(h('p', null, 'No lunches found for the days ahead.'), footer(h('button', { onClick: close }, 'Close'), h('button', { class: 'primary', onClick: again }, 'Try another')));
          return;
        }
        const { list, button } = tickList(menu, (m) => [h('strong', null, m.food), h('br'), h('span', { class: 'muted' }, dueLabel(m.date))], (n) => `Add ${n} day${n === 1 ? '' : 's'}`, async (picked) => {
          try { await api.setSchoolMenu(picked); toast('The menu’s in'); close(); } catch (e) { toast(/** @type {Error} */ (e).message); button.removeAttribute('disabled'); }
          await load();
        });
        show(h('p', { class: 'muted' }, 'Here’s the menu. Untick anything that’s wrong, then add the rest.'), list, footer(h('button', { onClick: close }, 'Cancel'), button));
      } });
  }

  /** @param {string} [memberId] */
  function addHomework(memberId) {
    if (!data) return;
    const subjects = data.subjects;
    let who = memberId || (kids()[0] || { grevId: '' }).grevId;
    let subject = 'Reading';
    let due = key(new Date(Date.now() + 86400000));
    const title = textField({ placeholder: 'What is it? e.g. Learn 10 spellings', maxLength: 100 });
    const layer = h('div', { class: 'assistant-layer centre' });
    const sheet = h('div', { class: 'sheet homework-sheet' });
    const date = dateField({ title: 'Due', value: due, onChange: (v) => { due = v || due; paintSheet(); } });
    const quick = /** @type {[string, string][]} */ ([
      ['Tomorrow', key(new Date(Date.now() + 86400000))], ['Friday', next(5)], ['Next Monday', next(1)],
    ]);
    const paintSheet = () => {
      date.set(due);
      sheet.replaceChildren(
        h('h2', null, '📚 New homework'),
        h('label', null, 'Whose'),
        h('div', { class: 'chips' }, ...kids().map((m) => h('button', { class: who === m.grevId ? 'choice on' : 'choice', onClick: () => { who = m.grevId; paintSheet(); } }, avatar(m), m.name))),
        h('label', null, 'Subject'),
        h('div', { class: 'chips' }, ...subjects.map((s) => h('button', { class: subject === s ? 'chip active' : 'chip', onClick: () => { subject = s; paintSheet(); } }, `${SUBJECT_ICONS[s] || '📝'} ${s}`))),
        title.el,
        h('label', null, `Due: ${dueLabel(due)}`),
        h('div', { class: 'row' }, ...quick.map(([label, day]) => h('button', { class: due === day ? 'chip active' : 'chip', onClick: () => { due = day; paintSheet(); } }, label))), date.el,
        h('div', { class: 'row actions' },
          h('button', { class: 'primary', onClick: async () => {
            if (!title.get().trim()) { toast('Say what the homework is.'); return; }
            try { await api.addHomework({ memberId: who, subject, title: title.get().trim(), due }); layer.remove(); } catch (e) { toast(/** @type {Error} */ (e).message); return; }
            await load();
          } }, 'Add homework'),
          h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel')));
    };
    paintSheet();
    layer.append(sheet);
    document.body.append(layer);
  }

  function addBreak() {
    let title = 'Half term';
    const today = key(new Date());
    let [from, to] = [today, today];
    const first = dateField({ title: 'First day off', value: from, onChange: (v) => { from = v || from; if (to < from) { to = from; last.set(to); } } });
    const last = dateField({ title: 'Last day off', value: to, onChange: (v) => { to = v || to; } });
    const name = textField({ value: title, placeholder: 'Name, e.g. Half term', maxLength: 60, onChange: (v) => { title = v; } });
    const layer = h('div', { class: 'assistant-layer centre' });
    const chips = h('div', { class: 'chips' });
    const paintChips = () => chips.replaceChildren(...BREAK_NAMES.map((n) => h('button', { class: title === n ? 'chip active' : 'chip', onClick: () => { title = n; name.set(n); paintChips(); } }, n)));
    paintChips();
    layer.append(h('div', { class: 'sheet' },
      h('h2', null, '🏖️ Add a holiday or day off'),
      chips, name.el,
      h('label', null, 'First day off'), first.el, h('label', null, 'Last day off'), last.el,
      h('div', { class: 'row actions' },
        h('button', { class: 'primary', onClick: async () => {
          try { await api.addBreak({ title: title.trim(), from, to: to < from ? from : to }); layer.remove(); } catch (e) { toast(/** @type {Error} */ (e).message); return; }
          await load();
        } }, 'Add'),
        h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'))));
    document.body.append(layer);
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'School'), h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onClick: () => addHomework() }, '📚 New homework')),
    body));
  paint();
  load();
  return () => { stopped = true; };
}
