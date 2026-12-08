// @ts-check
// The organiser's chores: who has what to do on a day, the leaderboard, treats to give, and adding or changing a chore.
import { api } from '../api.js';
import { h, toast, avatar, textField, dateText, folds, formatTime } from '../ui.js';
import { state } from '../main.js';
import { startOfDay, addDays, dayKey, sameDay, FAMILY_COLOUR, WEEK, daysText, shortDay } from '../cal.js';
import { dateField, numberField } from '../pickers.js';
import { emojiChoices, pictureOf, withPicture } from '../emoji.js';
import { PERIODS, earns, leaderboard, nameOfChore, ownersOf, peopleFor, pickUpChore, tickChore } from '../chores.js';
import { openRecords } from './family.js';
import { editRoutine } from './routines.js';

/** @typedef {import('../chores.js').Chore} Chore @typedef {import('../chores.js').MadeChore} MadeChore */

/** Pictures to start from for a chore; ➕ More has the rest. */
const CHORE_PICTURES = ['🧹', '🧽', '🍽️', '🧺', '🛏️', '🗑️', '🐶', '🐱', '🌱', '🚗', '🧸', '📚', '🛒', '🚿', '🪟', '🍳'];
const TREATS = ['🍦 Ice cream', '🍬 Sweets', '🎬 Pick the film', '🎮 Extra screen time', '🌙 Stay up later', '💷 Pocket money'];
const CATEGORIES = ['🍽️ Kitchen', '🧽 Cleaning', '🧺 Laundry', '🛏️ Bedrooms', '🛁 Bathroom', '🌳 Garden', '🐾 Pets', '🛒 Shopping', '🏫 School', '🚗 Car', '🔧 Jobs'];
/** @type {[string, string][]} */
const REPEATS = [['once', 'Once'], ['anytime', 'Anytime'], ['daily', 'Every day'], ['weekly', 'Every week'], ['fortnightly', 'Every 2 weeks'], ['monthly', 'Every month'], ['yearly', 'Every year']];
/** Those with a day to choose. */
const DATED = ['once', 'fortnightly', 'monthly', 'yearly'];
/** @type {[string, string][]} */
const SHARES = [['each', 'Everyone gets them all'], ['split', 'Split between them'], ['choose', 'Choose when it’s done']];
/** @type {[string | null, string][]} */
const ONLY = [[null, 'Everyone'], ['child', 'Children only'], ['adult', 'Adults only']];

/** Those that can be done on any days: what each time is in, and the most times. @type {Record<string, [string, number]>} */
const ANY_DAYS = { weekly: ['a week', 7], fortnightly: ['every 2 weeks', 14], monthly: ['a month', 28], yearly: ['a year', 50] };

/** @param {Pick<MadeChore, 'repeat' | 'days' | 'dueDay' | 'times'>} c */
export function howOften({ repeat, days, dueDay, times }) {
  if (times && ANY_DAYS[repeat]) return `${times === 1 ? 'Once' : times === 2 ? 'Twice' : `${times} times`} ${ANY_DAYS[repeat][0]}, any day`;
  if (repeat === 'weekly') return daysText(days || []);
  return repeat === 'once' && dueDay ? dateText(new Date(`${dueDay}T12:00`), { weekday: 'short', day: 'numeric', month: 'short' })
    : (REPEATS.find(([id]) => id === repeat) || REPEATS[0])[1];
}

/** A time of day (HH:mm) as this screen shows it. @param {string} time */
export const clock = (time) => formatTime(new Date(`2000-01-01T${time}`), state.status?.timeFormat || '24h');

/** @param {HTMLElement} body @param {() => boolean} showing whether the chores are still on screen @returns {() => void} shows them */
export function choresPart(body, showing) {
  const members = /** @type {NonNullable<typeof state.status>} */ (state.status).members;
  const member = (/** @type {string | null} */ id) => members.find((m) => m.grevId === id) || null;
  const nameOf = (/** @type {string} */ id) => (member(id) || { name: 'Someone' }).name;
  const fail = (/** @type {unknown} */ e) => toast(/** @type {Error} */ (e).message);
  let day = startOfDay(new Date());
  let period = 'week';
  /** Whether the leaderboard's dates are being chosen. */
  let choosing = false;
  /** The category shown; empty for all. */
  let category = '';

  async function paint() {
    const key = dayKey(day);
    /** @type {Chore[]} */
    let chores;
    let owed, board;
    try { [chores, owed, board] = await Promise.all([api.chores(key), api.owedRewards(), leaderboard(period, day, openEarned)]); } catch (e) { fail(e); return; }
    if (!showing()) return;
    const categories = [...new Set(chores.map((c) => c.category || ''))].filter(Boolean).sort();
    if (!categories.includes(category)) category = '';
    const listed = chores.filter((c) => !category || c.category === category);
    const groups = [...members.map((m) => /** @type {string | null} */ (m.grevId)), null]
      .map((id) => ({ id, list: listed.filter((c) => ownersOf(c).includes(id)) })).filter((g) => g.list.length);
    const repaint = (/** @type {boolean} */ changed) => { if (changed) paint(); };

    /** @param {Chore} c */
    const row = (c) => {
      const mine = !!state.member && c.pickers.includes(state.member.grevId);
      const details = [howOften(c), c.routine && c.routine.time ? clock(c.routine.time) : '', c.streak > 1 ? `🔥 ${c.streak} in a row` : '', c.times && c.times > 1 ? `${c.doneBefore + (c.done ? 1 : 0)} of ${c.times} done` : '', c.rota ? '🔄 Taking turns' : '', c.for ? (c.for === 'child' ? 'Children only' : 'Adults only') : '', c.category,
        c.done && c.doneBy.length && !c.routine ? `Done by ${c.doneBy.map(nameOf).join(', ')}` : c.share && c.pickers.length ? `${c.people ? '👥' : '🙋'} ${c.pickers.map(nameOf).join(', ')}` : ''];
      return h('div', { class: 'chore-row' },
        h('button', { class: c.done ? 'chore done' : 'chore', onClick: () => tickChore(c, key).then(repaint) },
          h('span', { class: 'tick' }, c.done ? '✓' : ''),
          h('span', { class: 'text' }, h('b', null, nameOfChore(c)), h('span', { class: 'points' }, earns(c)), h('small', null, details.filter(Boolean).join(' · ')))),
        !c.done && !c.memberId && !c.people ? h('button', { onClick: () => pickUpChore(c, key).then(repaint) },
          mine || (!c.share && c.pickers.length) ? 'Put back' : c.share ? '🙋 I’ll help' : '🙋 I’ll do it') : '',
        c.done && ['once', 'anytime'].includes(c.repeat) ? h('button', { onClick: () => paintForm(null, c) }, '🔁 Again') : '',
        h('button', { class: 'ghost', 'aria-label': `Change ${c.title}`, onClick: () => (c.routine ? editRoutine(c.id) : paintForm(c, c)) }, '✏️'));
    };

    const left = owed.reduce((/** @type {number} */ n, /** @type {{ count: number }} */ o) => n + o.count, 0);
    const today = startOfDay(new Date());
    const dayLabel = sameDay(day, today) ? 'Today' : sameDay(day, addDays(today, -1)) ? 'Yesterday' : sameDay(day, addDays(today, 1)) ? 'Tomorrow'
      : dateText(day, { weekday: 'long', day: 'numeric', month: 'long' });
    const between = period.includes('..') ? period.split('..') : null;
    const periodName = (/** @type {[string, string]} */ [id, name]) => (sameDay(day, today) || id === 'all' ? name : name.replace('Today', 'Day').replace(/This (.)/, (_, c) => c.toUpperCase()));
    const move = (/** @type {number} */ by) => () => { day = addDays(day, by); paint(); };

    body.replaceChildren(h('div', { class: 'chores-page' },
      h('div', { class: 'chores-top' },
        h('button', { 'aria-label': 'Day before', onClick: move(-1) }, '‹'), h('h2', null, dayLabel), h('button', { 'aria-label': 'Day after', onClick: move(1) }, '›'),
        ...(categories.length ? ['', ...categories].map((c) => h('button', { class: c === category ? 'choice on' : 'choice', onClick: () => { category = c; paint(); } }, c || 'All')) : []),
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: () => paintForm(null, null) }, '+ Add chore')),
      h('div', { class: 'chore-groups' }, ...(groups.length ? groups.map((g) => {
        const m = member(g.id);
        const left = g.list.filter((c) => !c.done && !c.anytime).length;
        return h('div', { class: 'card chore-group', style: { borderTopColor: m ? m.colour : FAMILY_COLOUR } },
          h('div', { class: 'row' }, m ? avatar(m) : h('span', { class: 'avatar', style: { background: FAMILY_COLOUR } }, '🏠'),
            h('h2', null, m ? m.name : 'Anyone'), h('span', { class: 'spacer' }), h('span', { class: 'muted' }, left ? `${left} to do` : g.list.every((c) => c.done) ? 'All done! 🎉' : 'Anytime')),
          ...g.list.map(row));
      }) : [h('div', { class: 'empty' }, h('div', { class: 'icon' }, '🧹'), h('p', null, 'No chores for this day.'))])),
      h('div', { class: 'chores-side' },
        h('div', { class: 'card' }, h('h2', null, '🏆 Leaderboard'),
          h('button', { class: choosing ? 'choice on' : 'choice', 'aria-expanded': String(choosing), onClick: () => { choosing = !choosing; paint(); } },
            `📅 ${between ? between.map((d) => dateText(new Date(`${d}T12:00`), { day: 'numeric', month: 'short' })).join(' – ') : periodName(PERIODS.find(([id]) => id === period) || PERIODS[1])} ${choosing ? '▴' : '▾'}`),
          choosing ? h('div', { class: 'periods' },
            h('div', { class: 'choices' }, ...PERIODS.map((p) => h('button', { class: p[0] === period ? 'choice on' : 'choice', onClick: () => { period = p[0]; choosing = false; paint(); } }, periodName(p))),
              between ? '' : h('button', { class: 'choice', onClick: () => { period = `${dayKey(addDays(day, -6))}..${key}`; paint(); } }, 'Choose dates')),
            ...(between ? ['From', 'To'].flatMap((name, n) => [h('label', null, name), dateField({ title: name, value: between[n], onChange: (v) => {
              between[n] = v || between[n];
              if (between[0] > between[1]) between[1 - n] = between[n];
              period = between.join('..');
              paint();
            } }).el]) : [])) : '',
          board,
          h('button', { onClick: () => openRecords('reward') }, left ? `🎁 Rewards · ${left} to give` : '🎁 Rewards')))));
  }

  /** What someone's points are for, to take off any that are wrong. @param {string} memberId */
  async function openEarned(memberId) {
    const [on, within] = [dayKey(day), period];
    const list = h('div', { class: 'earned' });
    async function draw() {
      /** @type {{ choreId: string, day: string, title: string, points: number }[]} */
      const earned = await api.choreEarned(memberId, on, within);
      list.replaceChildren(...(earned.length ? earned.map((e) => h('div', { class: 'list-item' },
        h('span', { class: 'text' }, e.title, h('small', null, `${dateText(new Date(`${e.day}T12:00`), { weekday: 'short', day: 'numeric', month: 'short' })} · ${e.points} ${e.points === 1 ? 'point' : 'points'}`)),
        h('button', { class: 'danger', onClick: async () => { try { await api.removeEarned(e.choreId, e.day, memberId); await draw(); paint(); } catch (x) { fail(x); } } }, 'Remove')))
        : [h('p', { class: 'muted' }, 'No points here.')]));
    }
    try { await draw(); } catch (e) { fail(e); return; }
    const layer = h('div', { class: 'assistant-layer centre' }, h('div', { class: 'sheet' }, h('h2', null, `${nameOf(memberId)}’s points`), list,
      h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: () => layer.remove() }, 'Done'))));
    document.body.append(layer);
  }

  /** Its points go too, unless it repeats and they're worth keeping. @param {Chore} chore */
  function remove(chore) {
    const finish = async (/** @type {boolean} */ keepPoints) => {
      layer.remove();
      try { await api.removeChore(chore.id, keepPoints); toast(keepPoints ? 'Chore removed. Its points stay.' : 'Chore and its points removed'); paint(); } catch (e) { fail(e); }
    };
    const layer = h('div', { class: 'assistant-layer centre' }, h('div', { class: 'sheet' }, h('h2', null, `Remove “${chore.title}”?`),
      h('p', { class: 'muted' }, 'What about the points it has earned?'),
      h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'), h('span', { class: 'spacer' }),
        h('button', { onClick: () => finish(true) }, 'Keep the points'), h('button', { class: 'danger', onClick: () => finish(false) }, 'Remove them too'))));
    if (['once', 'anytime'].includes(chore.repeat)) finish(false); else document.body.append(layer);
  }

  /** @param {Chore | null} old the one to change @param {MadeChore | null} from what to fill the form in with */
  async function paintForm(old, from) {
    /** @param {MadeChore | null} c */
    const filled = (c) => ({
      title: c ? c.title : '', people: (c && !c.rota && (c.people || (c.memberId && [c.memberId]))) || /** @type {string[]} */ ([]), rota: c ? c.rota : null, points: c ? c.points : 1, treat: (c && c.treat) || '', category: (c && c.category) || '',
      repeat: c ? c.repeat : 'once', days: c && c.days && c.days.length ? c.days : [day.getDay()], day: (old && old.dueDay) || dayKey(day), for: c ? c.for : null, share: c ? c.share : null, times: c ? c.times : null,
    });
    let draft = filled(from);
    /** @type {MadeChore[]} */
    let made = old ? [] : await api.choresMade().catch(() => []);
    if (!showing()) return;
    const form = h('div', { class: 'editor event-form' });
    const part = folds(form, () => draw(), made.length && !from ? 'again' : 'who');
    /** @param {string} label @param {boolean} on @param {() => void} pick @param {string} [colour] */
    const choice = (label, on, pick, colour) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); draw(); } },
      colour ? h('span', { class: 'dot', style: { background: colour } }) : null, label);
    const choices = (/** @type {(Node | null)[]} */ ...list) => h('div', { class: 'choices' }, ...list);
    const own = (/** @type {'treat' | 'category'} */ what, /** @type {string} */ placeholder) =>
      textField({ value: draft[what], placeholder, maxLength: 60, onChange: (v) => { draft[what] = v.trim(); draw(); } }).el;

    const draw = () => {
      const people = peopleFor(draft.for);
      const fits = (/** @type {string} */ id) => people.some((m) => m.grevId === id);
      draft.people = draft.people.filter(fits);
      if (draft.rota) draft.rota = draft.repeat === 'anytime' ? null : draft.rota.filter(fits);
      const anyDays = ANY_DAYS[draft.repeat];
      if (!anyDays) draft.times = null;
      else if (draft.times) draft.times = Math.min(draft.times, anyDays[1]);
      const anyone = !draft.people.length && !draft.rota;
      const several = draft.people.length > 1;
      if (several) draft.share = draft.share || 'each';
      const who = draft.rota ? `Taking turns: ${draft.rota.map(nameOf).join(', ')}` : draft.people.length ? draft.people.map(nameOf).join(', ')
        : `${draft.for === 'child' ? 'Any child' : draft.for === 'adult' ? 'Any adult' : 'Anyone'}${draft.share ? ', several people' : ''}`;
      const turn = draft.repeat === 'weekly' ? 'a week' : draft.repeat === 'fortnightly' ? '2 weeks' : draft.repeat === 'monthly' ? 'a month' : draft.repeat === 'yearly' ? 'a year' : 'a day';
      part.show(textField({ value: draft.title, placeholder: 'Chore, e.g. Feed the cat', maxLength: 80, onChange: (v) => { draft.title = v; } }).el, [
        made.length ? part('again', '🔁', 'Use one you’ve made before', '', ...[...new Set(made.map((c) => c.category || ''))].sort().flatMap((group) => [
          h('label', null, group || 'No category'),
          choices(...made.filter((c) => (c.category || '') === group).map((c) => h('button', { class: 'choice', onClick: () => { draft = filled(c); part.open('who'); draw(); } },
            c.title, h('small', { class: 'muted' }, earns(c)),
            h('span', { class: 'forget', role: 'button', 'aria-label': `Remove ${c.title} from here`, onClick: async (/** @type {Event} */ e) => {
              e.stopPropagation();
              try { await api.forgetMade(c.id); made = made.filter((x) => x !== c); draw(); } catch (x) { fail(x); }
            } }, '✕'))))])) : '',
        part('picture', pictureOf(draft.title) || '🖼️', 'Picture', pictureOf(draft.title) ? 'Shown before its name' : 'None',
          emojiChoices({ value: pictureOf(draft.title), suggested: CHORE_PICTURES, title: 'A picture for the chore', onPick: (e) => { draft.title = withPicture(draft.title, e); draw(); } }),
          pictureOf(draft.title) ? h('button', { class: 'ghost', onClick: () => { draft.title = withPicture(draft.title, ''); draw(); } }, '✕ No picture') : ''),
        part('who', '👥', 'Who', who,
          h('label', null, 'Who it’s for'), choices(...ONLY.map(([id, label]) => choice(label, draft.for === id, () => { draft.for = /** @type {any} */ (id); }))),
          h('label', null, 'Whose job (choose as many as you like)'),
          choices(choice('Anyone can pick it up', anyone, () => { draft.people = []; draft.rota = null; }, FAMILY_COLOUR),
            ...people.map((m) => choice(m.name, draft.people.includes(m.grevId), () => {
              draft.people = draft.people.includes(m.grevId) ? draft.people.filter((x) => x !== m.grevId) : [...draft.people, m.grevId];
              draft.rota = null;
            }, m.colour)),
            people.length > 1 && draft.repeat !== 'anytime' ? choice('🔄 Take turns', !!draft.rota, () => { draft.rota = draft.rota || people.map((m) => m.grevId); draft.people = []; }) : null),
          draft.rota ? h('label', null, `Who takes turns (${turn} each)`) : null,
          draft.rota ? choices(...people.map((m) => choice(m.name, (draft.rota || []).includes(m.grevId), () => {
            const rota = draft.rota || [];
            draft.rota = rota.includes(m.grevId) ? rota.filter((x) => x !== m.grevId) : [...rota, m.grevId];
          }, m.colour))) : null,
          ...(anyone ? [h('label', null, 'How many can do it'),
            choices(choice('One person', !draft.share, () => { draft.share = null; }), choice('Several people', !!draft.share, () => { draft.share = draft.share || 'each'; }))] : []),
          ...((anyone && draft.share) || several ? [h('label', null, 'How they get the points'),
            choices(...SHARES.map(([id, label]) => choice(label, draft.share === id, () => { draft.share = /** @type {any} */ (id); })))] : [])),
        part('earns', '⭐', 'Points and treat', earns({ points: draft.points, treat: draft.treat, share: anyone || several ? draft.share : null }),
          h('label', null, 'Points'), numberField({ title: 'Points', value: draft.points, min: 0, max: 100, steps: [-5, -1, 1, 5], onChange: (n) => { draft.points = n || 0; draw(); } }),
          h('label', null, 'Treat'), choices(choice('None', !draft.treat, () => { draft.treat = ''; }), ...TREATS.map((t) => choice(t, draft.treat === t, () => { draft.treat = t; }))),
          own('treat', 'Another treat')),
        part('often', '📅', 'How often', howOften({ repeat: draft.repeat, days: draft.days, dueDay: draft.day, times: draft.times }),
          choices(...REPEATS.map(([id, label]) => choice(label, draft.repeat === id, () => { draft.repeat = id; }))),
          draft.repeat === 'anytime' ? h('p', { class: 'muted' }, 'It stays on the list until it’s done.') : null,
          ...(anyDays ? [h('label', null, 'When'),
            choices(choice(draft.repeat === 'weekly' ? 'Set days' : 'A set day', !draft.times, () => { draft.times = null; }), choice('Any day', !!draft.times, () => { draft.times = draft.times || 1; }))] : []),
          ...(anyDays && draft.times ? [h('label', null, `How many times ${anyDays[0]}`),
            numberField({ title: 'Times', value: draft.times, min: 1, max: anyDays[1], onChange: (n) => { draft.times = n || 1; draw(); } })] : []),
          draft.repeat === 'weekly' && !draft.times ? choices(...WEEK.map((d) => choice(shortDay(d), draft.days.includes(d), () => {
            draft.days = draft.days.includes(d) ? draft.days.filter((x) => x !== d) : [...draft.days, d];
          }))) : null,
          ...(DATED.includes(draft.repeat) && !draft.times ? [h('label', null, draft.repeat === 'once' ? 'Day' : 'First day'),
            dateField({ title: 'Day', value: draft.day, onChange: (v) => { draft.day = v || draft.day; draw(); } }).el] : [])),
        part('category', '🏷️', 'Category', draft.category || 'None',
          choices(choice('None', !draft.category, () => { draft.category = ''; }),
            ...[...new Set([...CATEGORIES, ...made.map((c) => c.category || ''), draft.category])].filter(Boolean).map((c) => choice(c, draft.category === c, () => { draft.category = c; }))),
          own('category', 'Another category')),
      ],
        h('div', { class: 'row actions' },
          h('button', { class: 'ghost', onClick: paint }, 'Cancel'),
          old ? h('button', { class: 'danger', onClick: () => remove(old) }, 'Remove') : null,
          h('span', { class: 'spacer' }),
          h('button', { class: 'primary', onClick: save }, old ? 'Save' : 'Add chore')));
    };
    async function save() {
      if (!draft.title.trim()) { toast('Give the chore a name.'); return; }
      if (draft.rota && draft.rota.length < 2) { toast('Choose at least two people to take turns.'); return; }
      if (draft.repeat === 'weekly' && !draft.times && !draft.days.length) { toast('Choose the days of the week.'); return; }
      try {
        const body = { ...draft, memberId: draft.people.length === 1 ? draft.people[0] : null };
        await (old ? api.changeChore(old.id, body) : api.addChore(body));
        toast(old ? 'Saved' : 'Chore added');
        paint();
      } catch (e) { fail(e); }
    }
    draw();
    body.replaceChildren(h('div', { class: 'card editor-card part-form' }, h('h2', null, old ? 'Change chore' : 'New chore'), form));
  }

  return paint;
}
