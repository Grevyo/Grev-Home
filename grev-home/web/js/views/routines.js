// @ts-check
// Routines: morning, bedtime and after-school, step by step with big pictures. Children tap each step off; when
// every step is done there is a celebration. Ticks last for the day (kept on this screen).
import { api } from '../api.js';
import { h, toast, avatar } from '../ui.js';
import { state, go } from '../main.js';
import { openRecords } from './family.js';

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

const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
/** @param {string} id @returns {Set<number>} */
function ticks(id) {
  try {
    const saved = JSON.parse(localStorage.getItem(`routine:${id}`) || 'null');
    return saved && saved.day === todayKey() ? new Set(saved.done) : new Set();
  } catch { return new Set(); }
}
/** @param {string} id @param {Set<number>} done */
function saveTicks(id, done) { localStorage.setItem(`routine:${id}`, JSON.stringify({ day: todayKey(), done: [...done] })); }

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

/** @param {HTMLElement} root */
export function renderRoutines(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  /** @type {any[]} */
  let routines = [];
  /** @type {any | null} */
  let open = null;
  const body = h('div', { class: 'routines-body' });
  const title = h('span', { class: 'title' }, 'Routines');
  const back = h('button', { onClick: () => { if (open) { open = null; paint(); } else go('home'); } }, '← Home');

  async function load() {
    try { routines = (await api.records('routine')).records.map((/** @type {any} */ r) => r.record); } catch (e) { toast(/** @type {Error} */ (e).message); }
    paint();
  }

  const member = (/** @type {string | null} */ id) => (id ? status.members.find((m) => m.grevId === id) || null : null);
  const steps = (/** @type {any} */ r) => (r.body || '').split('\n').map((/** @type {string} */ l) => l.trim()).filter(Boolean);

  function paint() {
    back.textContent = open ? '← Routines' : '← Home';
    title.textContent = open ? `${open.extra.emoji || '🌅'} ${open.title}` : 'Routines';
    if (open) { paintRoutine(open); return; }
    if (!routines.length) {
      body.replaceChildren(h('div', { class: 'card' },
        h('h2', null, 'No routines yet'),
        h('p', { class: 'muted' }, 'Make a morning or bedtime routine: write each step on its own line, like "Brush teeth", "Get dressed", "Shoes on". Grev adds the pictures.'),
        h('button', { class: 'primary', onClick: () => openRecords('routine') }, '+ Make a routine')));
      return;
    }
    body.replaceChildren(h('div', { class: 'routine-grid' }, ...routines.map((r) => {
      const all = steps(r);
      const done = ticks(r.id);
      const m = member(r.memberId);
      return h('button', { class: done.size && done.size >= all.length ? 'routine-card finished' : 'routine-card', style: m ? { borderTopColor: m.colour } : {}, onClick: () => { open = r; paint(); } },
        h('span', { class: 'routine-emoji' }, r.extra.emoji || '🌅'),
        h('div', { class: 'medium' }, r.title),
        h('div', { class: 'row' }, m ? avatar(m) : '', h('span', { class: 'muted' }, `${m ? m.name : 'Everyone'}${r.extra.time ? ` · ${r.extra.time}` : ''}`)),
        h('div', { class: 'routine-progress' }, h('i', { style: { width: `${all.length ? (100 * Math.min(done.size, all.length)) / all.length : 0}%` } })),
        h('div', { class: 'small muted' }, done.size >= all.length && all.length ? 'All done today! 🎉' : `${done.size} of ${all.length} done`));
    }), h('button', { class: 'routine-card add', onClick: () => openRecords('routine') }, h('span', { class: 'routine-emoji' }, '➕'), h('div', { class: 'medium' }, 'Change routines'))));
  }

  /** @param {any} r */
  function paintRoutine(r) {
    const all = steps(r);
    const done = ticks(r.id);
    const progress = h('div', { class: 'routine-progress big' }, h('i', { style: { width: `${all.length ? (100 * done.size) / all.length : 0}%` } }));
    const finished = all.length > 0 && done.size >= all.length;
    body.replaceChildren(
      progress,
      finished ? h('div', { class: 'routine-done' }, h('div', { class: 'routine-party' }, '🎉'), h('h2', null, `All done${member(r.memberId) ? `, ${member(r.memberId)?.name}` : ''}! Brilliant!`),
        h('button', { class: 'ghost', onClick: () => { saveTicks(r.id, new Set()); paint(); } }, '↺ Start again')) : '',
      h('div', { class: 'step-grid' }, ...all.map((line, i) => {
        const [icon, words] = stepParts(line);
        const isDone = done.has(i);
        const isNext = !isDone && [...Array(i).keys()].every((j) => done.has(j));
        return h('button', {
          class: `step${isDone ? ' done' : ''}${isNext ? ' next' : ''}`,
          onClick: () => {
            if (isDone) done.delete(i); else done.add(i);
            saveTicks(r.id, done);
            if (!isDone && done.size === all.length) celebrate();
            paint();
          },
        }, h('span', { class: 'step-icon' }, icon), h('span', { class: 'step-words' }, words), h('span', { class: 'step-tick' }, isDone ? '✓' : String(i + 1)));
      })));
  }

  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, back, title, h('span', { class: 'spacer' })), body));
  load();
}
