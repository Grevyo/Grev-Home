// @ts-check
// Routines: set up here, then each person has theirs in their chores to tick off, step by step. They earn points, and
// extra for doing them several times in a row.
import { api } from '../api.js';
import { h, toast, avatar, textField, folds } from '../ui.js';
import { state, go, onBack } from '../main.js';
import { FAMILY_COLOUR, WEEK, dayKey, shortDay } from '../cal.js';
import { dateField, numberField, timeField } from '../pickers.js';
import { emojiChoices } from '../emoji.js';
import { earns } from '../chores.js';
import { clock, howOften } from './chores.js';

/** @typedef {import('../chores.js').MadeChore & { routine: import('../chores.js').Routine }} SavedRoutine */

/** Pictures for steps that don't start with one. */
const STEP_ICONS = /** @type {[string[], string][]} */ ([
  [['teeth', 'toothbrush'], '🪥'], [['breakfast', 'cereal', 'eat'], '🥣'], [['dressed', 'clothes', 'uniform'], '👕'], [['shoes'], '👟'],
  [['coat', 'jacket'], '🧥'], [['bag', 'backpack', 'book bag'], '🎒'], [['toilet', 'wee', 'loo'], '🚽'], [['wash', 'face', 'hands'], '🧼'],
  [['hair', 'brush hair', 'comb'], '💇'], [['bath', 'shower'], '🛁'], [['pyjamas', 'pjs', 'pajamas'], '🩳'], [['story', 'read', 'book'], '📖'],
  [['bed', 'sleep', 'lights out'], '🛏️'], [['water', 'drink'], '💧'], [['tidy', 'toys'], '🧸'], [['homework', 'spellings'], '✏️'],
  [['lunch', 'packed lunch'], '🥪'], [['medicine', 'vitamin'], '💊'], [['pet', 'feed the', 'dog', 'cat'], '🐾'], [['screen', 'tablet', 'tv'], '📺'],
  [['kiss', 'hug', 'cuddle'], '🤗'], [['sun cream', 'suncream'], '🧴'], [['glasses'], '👓'], [['practice', 'piano', 'instrument'], '🎹'],
]);

/** Splits a step into its picture and words. @param {string} line @returns {[string, string]} */
export function stepParts(line) {
  const text = line.trim();
  const match = text.match(/^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)\s*(.*)$/u);
  if (match) return [match[1], match[2]];
  const lower = text.toLowerCase();
  const found = STEP_ICONS.find(([words]) => words.some((w) => lower.includes(w)));
  return [found ? found[1] : '⭐', text];
}

/** Confetti over the whole screen for a few seconds. */
export function celebrate() {
  const layer = h('div', { class: 'confetti' });
  const colours = ['#2FC7FF', '#8B5CF6', '#FF5C7A', '#FF9F1C', '#3EE08F', '#F7D046'];
  for (let i = 0; i < 80; i++) {
    layer.append(h('i', { style: { left: `${Math.random() * 100}%`, background: colours[i % colours.length], animationDelay: `${Math.random() * 0.8}s`, animationDuration: `${2 + Math.random() * 1.5}s` } }));
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 4000);
}

const PICTURES = ['🌅', '🌙', '🎒', '🛁', '🏫', '⚽', '🧸', '📚', '💪', '💊', '🐾', '🧹'];
const STEPS = ['Get dressed', 'Brush teeth', 'Wash face', 'Breakfast', 'Pack bag', 'Shoes on', 'Tidy toys', 'Homework', 'Bath', 'Pyjamas', 'Read a book', 'Into bed'];
/** @type {[string, string][]} */
const REPEATS = [['daily', 'Every day'], ['weekly', 'Certain days'], ['fortnightly', 'Every 2 weeks'], ['monthly', 'Every month'], ['yearly', 'Every year']];
/** Ready-made routines to start from. @type {{ title: string, emoji: string, time: string | null, minutes: number, steps: string[] }[]} */
const STARTS = [
  { title: 'Morning', emoji: '🌅', time: '07:00', minutes: 45, steps: ['Get dressed', 'Brush teeth', 'Wash face', 'Breakfast', 'Pack bag', 'Shoes on'] },
  { title: 'After school', emoji: '🎒', time: '16:00', minutes: 60, steps: ['Unpack bag', 'Drink of water', 'Homework', 'Tidy toys'] },
  { title: 'Bedtime', emoji: '🌙', time: '19:00', minutes: 30, steps: ['Bath', 'Pyjamas', 'Brush teeth', 'Read a book', 'Into bed'] },
  { title: 'Weekend jobs', emoji: '🧹', time: null, minutes: 30, steps: ['Make bed', 'Tidy toys', 'Feed the pets'] },
];
/** Morning, afternoon, evening or any time, from when it starts. @param {string | null} time */
const partOfDay = (time) => (!time ? 'Any time' : time < '12:00' ? 'Morning' : time < '17:00' ? 'Afternoon' : 'Evening');
const DAY_PARTS = /** @type {[string, string][]} */ ([['Morning', '🌅'], ['Afternoon', '☀️'], ['Evening', '🌙'], ['Any time', '🔁']]);
const lasts = (/** @type {number} */ n) => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`);

/** The routine to open with. @type {string | null} */
let wanted = null;
/** Opens a routine to change it. @param {string} id */
export function editRoutine(id) { wanted = id; go('routines'); }

/** @param {HTMLElement} root */
export function renderRoutines(root) {
  const members = /** @type {NonNullable<typeof state.status>} */ (state.status).members;
  const fail = (/** @type {unknown} */ e) => toast(/** @type {Error} */ (e).message);
  let editing = false;
  const body = h('div', { class: 'routines-body' });
  const add = h('button', { class: 'primary', onClick: () => edit(null) }, '+ Add routine');
  onBack(() => { const was = editing; if (was) load(); return was; });

  async function load() {
    /** @type {SavedRoutine[]} */
    let routines;
    try { routines = await api.routines(); } catch (e) { fail(e); return; }
    const open = routines.find((r) => r.id === wanted);
    wanted = null;
    if (open) { edit(open); return; }
    editing = false;
    add.hidden = false;
    /** @param {SavedRoutine} r */
    const card = (r) => {
      const who = members.filter((m) => (r.people ? r.people.includes(m.grevId) : !r.memberId || r.memberId === m.grevId));
      const { time, steps, streaks, calendar, minutes, emoji } = r.routine;
      return h('button', { class: 'routine-card', onClick: () => edit(r) },
        h('div', { class: 'routine-head' }, h('span', { class: 'routine-emoji' }, emoji || '🌅'),
          h('div', { style: { flex: '1' } }, h('div', { class: 'medium' }, r.title), h('div', { class: 'muted' }, [howOften(r), calendar ? '📅 On the calendar' : ''].filter(Boolean).join(' · '))),
          time ? h('span', { class: 'routine-time' }, clock(time), h('small', null, lasts(minutes))) : null),
        steps.length ? h('div', { class: 'routine-steps' }, ...steps.slice(0, 8).map((s) => { const [icon, words] = stepParts(s); return h('span', { title: words }, icon); }),
          steps.length > 8 ? h('span', { class: 'more' }, `+${steps.length - 8}`) : null, h('span', { class: 'steps-count' }, `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`))
          : h('div', { class: 'muted' }, 'No steps yet: tap to add some'),
        h('div', { class: 'row routine-foot' }, h('div', { class: 'row' }, ...(who.length ? who : members).map((m) => avatar(m))), h('span', { class: 'spacer' }),
          h('span', { class: 'small' }, [earns({ ...r, share: null }), streaks && streaks.length ? '🔥 Streaks' : ''].filter(Boolean).join(' · '))));
    };
    const byTime = [...routines].sort((a, b) => (a.routine.time || '99').localeCompare(b.routine.time || '99'));
    body.replaceChildren(routines.length ? h('div', { class: 'routine-parts' }, ...DAY_PARTS.flatMap(([name, icon]) => {
      const here = byTime.filter((r) => partOfDay(r.routine.time) === name);
      return here.length ? [h('h3', { class: 'routine-part' }, `${icon} ${name}`), h('div', { class: 'routine-grid' }, ...here.map(card))] : [];
    })) : h('div', { class: 'card' }, h('h2', null, 'No routines yet'),
      h('p', { class: 'muted' }, 'Set one up for mornings, bedtime or anything that repeats. It goes in the chores of everyone it’s for. Start from one of these:'),
      h('div', { class: 'choices' }, ...STARTS.map((s) => h('button', { class: 'choice', onClick: () => edit(null, s) }, `${s.emoji} ${s.title}`)))));
  }

  /** @param {SavedRoutine | null} old @param {typeof STARTS[number]} [start] */
  function edit(old, start) {
    editing = true;
    add.hidden = true;
    const r = old ? old.routine : null;
    const draft = {
      title: old ? old.title : '', people: old ? old.people || (old.memberId ? [old.memberId] : []) : /** @type {string[]} */ ([]), points: old ? old.points : 1,
      repeat: old ? old.repeat : 'daily', days: (old && old.days) || [1, 2, 3, 4, 5], day: (old && old.dueDay) || dayKey(new Date()),
      steps: r ? [...r.steps] : /** @type {string[]} */ ([]), emoji: (r && r.emoji) || PICTURES[0], time: r ? r.time : null, minutes: r ? r.minutes : 30, calendar: !!r && r.calendar,
      streaks: r && r.streaks ? r.streaks.map((s) => ({ ...s })) : old ? [] : [{ times: 7, points: 5, treat: /** @type {string | null} */ (null) }],
    };
    const form = h('div', { class: 'editor event-form' });
    const part = folds(form, () => draw(), 'who');
    /** @param {string} label @param {boolean} on @param {() => void} pick @param {string} [colour] */
    const choice = (label, on, pick, colour) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); draw(); } },
      colour ? h('span', { class: 'dot', style: { background: colour } }) : null, label);
    const choices = (/** @type {(Node | null)[]} */ ...list) => h('div', { class: 'choices' }, ...list);
    const addStep = (/** @type {string} */ step) => { if (step.trim() && !draft.steps.includes(step.trim())) draft.steps.push(step.trim()); };
    const toggle = (/** @type {any[]} */ list, /** @type {any} */ x) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

    /** Fills it in from a ready-made one. @param {typeof STARTS[number]} s */
    const use = (s) => { Object.assign(draft, { title: draft.title.trim() ? draft.title : s.title, emoji: s.emoji, time: s.time, minutes: s.minutes, steps: [...s.steps] }); part.open('steps'); };
    if (start) use(start);
    const draw = () => part.show(h('div', { class: 'routine-top' },
      textField({ value: draft.title, placeholder: 'Routine, e.g. Morning', maxLength: 80, onChange: (v) => { draft.title = v; } }).el,
      old ? '' : h('div', { class: 'choices' }, h('span', { class: 'muted' }, 'Start from'), ...STARTS.map((s) => h('button', { class: 'choice', onClick: () => { use(s); draw(); } }, `${s.emoji} ${s.title}`)))), [
      part('who', '👥', 'Who', members.filter((m) => draft.people.includes(m.grevId)).map((m) => m.name).join(', ') || 'Everyone',
        h('p', { class: 'muted' }, 'Each person has their own to tick off in their chores.'),
        choices(choice('Everyone', !draft.people.length, () => { draft.people = []; }, FAMILY_COLOUR),
          ...members.map((m) => choice(m.name, draft.people.includes(m.grevId), () => { draft.people = toggle(draft.people, m.grevId); }, m.colour)))),
      part('often', '🔁', 'How often', howOften({ repeat: draft.repeat, days: draft.days, dueDay: draft.day, times: null }),
        choices(...REPEATS.map(([id, label]) => choice(label, draft.repeat === id, () => { draft.repeat = id; }))),
        draft.repeat === 'weekly' ? choices(...WEEK.map((d) => choice(shortDay(d), draft.days.includes(d), () => { draft.days = toggle(draft.days, d); }))) : null,
        ...(['daily', 'weekly'].includes(draft.repeat) ? [] : [h('label', null, 'First day'), dateField({ title: 'First day', value: draft.day, onChange: (v) => { draft.day = v || draft.day; draw(); } }).el])),
      part('steps', '👣', 'Steps', draft.steps.length ? String(draft.steps.length) : 'None',
        ...draft.steps.map((s, i) => h('div', { class: 'list-item' }, h('span', { class: 'text' }, stepParts(s).join(' ')),
          i ? h('button', { 'aria-label': `Move ${s} up`, onClick: () => { draft.steps.splice(i - 1, 2, s, draft.steps[i - 1]); draw(); } }, '↑') : null,
          i < draft.steps.length - 1 ? h('button', { 'aria-label': `Move ${s} down`, onClick: () => { draft.steps.splice(i, 2, draft.steps[i + 1], s); draw(); } }, '↓') : null,
          h('button', { 'aria-label': `Remove ${s}`, onClick: () => { draft.steps.splice(i, 1); draw(); } }, '✕'))),
        h('label', null, 'Add a step'), choices(...STEPS.filter((s) => !draft.steps.includes(s)).map((s) => choice(stepParts(s).join(' '), false, () => addStep(s)))),
        textField({ placeholder: 'Another step, e.g. Brush teeth (2 min)', maxLength: 80, onChange: (v) => { addStep(v); draw(); } }).el,
        h('p', { class: 'muted small-text' }, 'Each step gets a countdown ring when it’s next. Put “(2 min)” after a step to give it its own time; the rest share the routine’s.')),
      part('when', '📅', 'Time and calendar', [draft.time ? clock(draft.time) : 'Any time', draft.calendar ? 'on the calendar' : ''].filter(Boolean).join(', '),
        h('label', null, 'Starts at'), timeField({ title: 'Starts at', value: draft.time, optional: true, onChange: (v) => { draft.time = v; draw(); } }),
        ...(draft.time ? [h('label', null, 'Lasts'), numberField({ title: 'Minutes', value: draft.minutes, min: 5, max: 720, steps: [-15, -5, 5, 15], unit: lasts, onChange: (n) => { draft.minutes = n || 30; } })] : []),
        h('label', null, 'Show it on the calendar'), choices(choice('No', !draft.calendar, () => { draft.calendar = false; }), choice('Yes, as an event', draft.calendar, () => { draft.calendar = true; }))),
      part('points', '⭐', 'Points', earns({ points: draft.points, treat: null, share: null }) || 'None',
        h('label', null, 'Each time it’s done'), numberField({ title: 'Points', value: draft.points, max: 100, steps: [-5, -1, 1, 5], onChange: (n) => { draft.points = n || 0; draw(); } })),
      part('streaks', '🔥', 'Streak rewards', draft.streaks.map((s) => `${s.times} in a row`).join(', ') || 'None',
        h('p', { class: 'muted' }, 'Extra for not missing one. Each is earned again every time: one for 7 in a row comes at 7, 14, 21…'),
        ...draft.streaks.map((s, i) => h('div', { class: 'streak' },
          h('label', null, 'In a row'), numberField({ title: 'In a row', value: s.times, min: 2, max: 365, onChange: (n) => { s.times = n || 2; draw(); } }),
          h('label', null, 'Extra points'), numberField({ title: 'Extra points', value: s.points, max: 1000, steps: [-5, -1, 1, 5], onChange: (n) => { s.points = n || 0; } }),
          textField({ value: s.treat || '', placeholder: 'A treat too, e.g. Pick the film', maxLength: 60, onChange: (v) => { s.treat = v.trim() || null; } }).el,
          h('button', { class: 'danger', onClick: () => { draft.streaks.splice(i, 1); draw(); } }, 'Remove this reward'))),
        draft.streaks.length < 10 ? h('button', { onClick: () => { draft.streaks.push({ times: draft.streaks.length ? Math.min(365, Math.max(...draft.streaks.map((s) => s.times)) * 2) : 7, points: 5, treat: null }); draw(); } }, '+ Add a streak reward') : null),
      part('picture', '🖼️', 'Picture', draft.emoji, emojiChoices({ value: draft.emoji, suggested: PICTURES, title: 'A picture for the routine', onPick: (e) => { draft.emoji = e; draw(); } })),
    ],
      h('div', { class: 'row actions' },
        h('button', { class: 'ghost', onClick: load }, 'Cancel'),
        old ? h('button', { class: 'danger', onClick: () => remove(old) }, 'Delete') : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: save }, old ? 'Save' : 'Add routine')));

    async function save() {
      if (!draft.title.trim()) { toast('Give the routine a name.'); return; }
      if (draft.repeat === 'weekly' && !draft.days.length) { toast('Choose the days of the week.'); return; }
      try { await api.keepRoutine(old && old.id, draft); toast(old ? 'Saved' : 'Added to their chores'); load(); } catch (e) { fail(e); }
    }
    draw();
    body.replaceChildren(h('div', { class: 'card editor-card part-form' }, h('h2', null, old ? 'Change routine' : 'New routine'), form));
  }

  /** @param {SavedRoutine} r */
  function remove(r) {
    const finish = async (/** @type {boolean} */ keepPoints) => {
      layer.remove();
      try { await api.removeChore(r.id, keepPoints); toast('Routine deleted'); load(); } catch (e) { fail(e); }
    };
    const layer = h('div', { class: 'assistant-layer centre' }, h('div', { class: 'sheet' }, h('h2', null, `Delete “${r.title}”?`),
      h('p', { class: 'muted' }, 'It goes from everyone’s chores and the calendar. What about the points it has earned?'),
      h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'), h('span', { class: 'spacer' }),
        h('button', { onClick: () => finish(true) }, 'Keep the points'), h('button', { class: 'danger', onClick: () => finish(false) }, 'Remove them too'))));
    document.body.append(layer);
  }

  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'Routines'), h('span', { class: 'spacer' }), add), body));
  load();
}
