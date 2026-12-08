// @ts-check
// Chores, shared by the chores page and the home screen's tile: ticking them off, and the leaderboard.
import { api } from './api.js';
import { h, toast, avatar } from './ui.js';
import { state } from './main.js';
import { dayKey } from './cal.js';
import { numberField } from './pickers.js';
import { celebrate, stepParts } from './views/routines.js';
import { chime } from './reminders.js';

/** @typedef {{ steps: string[], emoji: string | null, time: string | null, minutes: number, calendar: boolean,
 *   streaks: { times: number, points: number, treat: string | null }[] | null }} Routine what makes a chore a routine: everyone it's for has their own */
/** @typedef {{ id: string, title: string, memberId: string | null, points: number, repeat: string, days: number[] | null, dueDay: string | null, rota: string[] | null,
 *   treat: string | null, category: string | null, for: 'child' | 'adult' | null, share: 'each' | 'split' | 'choose' | null,
 *   times: number | null, anytime: boolean, people: string[] | null, routine: Routine | null }} MadeChore */
/** @typedef {MadeChore & { done: boolean, doneBy: string[], pickers: string[], doneBefore: number, streak: number }} Chore a chore on a day */

/** @type {[string, string][]} */
export const PERIODS = [['day', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['all', 'All time']];

/** What a chore earns. @param {Pick<MadeChore, 'points' | 'treat' | 'share'>} c */
export const earns = (c) => [c.points ? `${c.points} ${c.points === 1 ? 'pt' : 'pts'}${c.share === 'each' ? ' each' : c.share ? ' shared' : ''}` : '', c.treat ? `🎁 ${c.treat}` : ''].filter(Boolean).join(' · ');

/** Whose job it is, or who picked it up; null for anyone's. @param {Chore} c */
export const ownerOf = (c) => c.memberId || (c.share ? null : c.pickers[0] || null);

/** Everyone whose job it is; [null] for anyone's. @param {Chore} c @returns {(string | null)[]} */
export const ownersOf = (c) => c.people || [ownerOf(c)];

/** Whoever it's for. @param {'child' | 'adult' | null} only */
export const peopleFor = (only) => (state.status ? state.status.members : []).filter((m) => !only || (m.role === 'child') === (only === 'child'));

/** Whoever unlocked, if it's for them; otherwise it asks. @param {string} title @param {Chore} c @returns {Promise<string | null>} */
function askWho(title, c) {
  const people = peopleFor(c.for);
  const me = people.find((m) => state.member && m.grevId === state.member.grevId);
  if (me) return Promise.resolve(me.grevId);
  return new Promise((resolve) => {
    const layer = h('div', { class: 'assistant-layer centre' });
    const pick = (/** @type {string | null} */ id) => () => { layer.remove(); resolve(id); };
    layer.append(h('div', { class: 'sheet' }, h('h2', null, title),
      h('div', { class: 'who-choices' }, ...people.map((m) => h('button', { class: 'member', onClick: pick(m.grevId) }, avatar(m, true), m.name))),
      people.length ? '' : h('p', { class: 'muted' }, `It’s only for ${c.for === 'child' ? 'children' : 'adults'}, and there are none yet.`),
      h('button', { class: 'ghost', onClick: pick(null) }, 'Cancel')));
    document.body.append(layer);
  });
}

/** Everyone who did a chore that several people can, and what each gets if they choose. @param {Chore} c @returns {Promise<{ members: string[], points: number[] | null } | null>} */
function askEveryone(c) {
  return new Promise((resolve) => {
    const people = peopleFor(c.for);
    const me = state.member ? [state.member.grevId] : [];
    let who = (c.pickers.length ? c.pickers : me).filter((id) => people.some((m) => m.grevId === id));
    /** @type {number[]} */
    let points = [];
    const share = () => { points = who.map((_, i) => Math.floor(c.points / who.length) + (i < c.points % who.length ? 1 : 0)); };
    share();
    const layer = h('div', { class: 'assistant-layer centre' });
    const body = h('div', { class: 'who-did' });
    const done = (/** @type {{ members: string[], points: number[] | null } | null} */ answer) => { layer.remove(); resolve(answer); };
    const draw = () => body.replaceChildren(
      h('div', { class: 'who-choices' }, ...people.map((m) => h('button', { class: who.includes(m.grevId) ? 'member on' : 'member', onClick: () => {
        who = who.includes(m.grevId) ? who.filter((id) => id !== m.grevId) : [...who, m.grevId];
        share();
        draw();
      } }, avatar(m, true), m.name))),
      ...(c.share === 'choose' && who.length > 1 ? who.map((id, i) => h('div', { class: 'row' }, h('b', null, (people.find((m) => m.grevId === id) || { name: '' }).name), h('span', { class: 'spacer' }),
        numberField({ title: 'Points', value: points[i], min: 0, max: c.points, onChange: (n) => { points[i] = n || 0; } }))) : []));
    draw();
    layer.append(h('div', { class: 'sheet' }, h('h2', null, `Who did “${c.title}”?`), h('p', { class: 'muted' }, 'Choose everyone who helped.'), body,
      h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => done(null) }, 'Cancel'), h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: () => {
          if (!who.length) { toast('Choose who did it.'); return; }
          if (c.share === 'choose' && points.reduce((a, b) => a + b, 0) > c.points) { toast(`There are only ${c.points} points to share.`); return; }
          done({ members: who, points: c.share === 'choose' ? points : null });
        } }, 'Done'))));
    document.body.append(layer);
  });
}

/** Its name, with a routine's picture. @param {MadeChore} c */
export const nameOfChore = (c) => (c.routine ? `${c.routine.emoji || '🌅'} ${c.title}` : c.title);

/** The steps of someone's routine, to tap off one by one. They last the day, on this screen. @param {Chore} c @param {string} day @returns {Promise<boolean>} whether it's all done */
function doSteps(c, day) {
  const steps = /** @type {Routine} */ (c.routine).steps;
  const who = (state.status ? state.status.members : []).find((m) => m.grevId === c.memberId);
  const key = `routine:${c.id}:${c.memberId}`;
  /** @type {Set<string>} */
  let done = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    if (saved && saved.day === day) done = new Set(saved.done);
  } catch { /* none done yet */ }
  // A timer for the step that's next: its own minutes ("Brush teeth (2 min)") or a share of the routine's.
  const share = Math.max(1, Math.round(((/** @type {Routine} */ (c.routine).minutes || 30) * 60) / Math.max(1, steps.length)));
  const secondsFor = (/** @type {string} */ line) => { const m = /\((\d{1,3})\s*min/i.exec(line); return m ? Number(m[1]) * 60 : share; };
  return new Promise((resolve) => {
    /** @type {string | null} the step being timed */
    let timing = null;
    let left = 0;
    let paused = false;
    const ring = h('div', { class: 'step-timer' });
    const tick = setInterval(() => {
      if (paused || !timing || left <= 0) return;
      left--;
      if (left === 0) chime();
      paintRing();
    }, 1000);
    const paintRing = () => {
      const next = steps.find((s) => !done.has(s)) || null;
      if (next !== timing) { timing = next; left = next ? secondsFor(next) : 0; paused = false; }
      if (!next) { ring.replaceChildren(); return; }
      const total = secondsFor(next);
      const over = left <= 0;
      const [icon, words] = stepParts(next);
      const r = 52;
      const around = 2 * Math.PI * r;
      const dial = h('div', { class: over ? 'timer-ring over' : 'timer-ring' }, h('span', { class: 'timer-icon' }, icon), h('b', null, over ? 'Time!' : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`));
      dial.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="${r}" class="track"/><circle cx="60" cy="60" r="${r}" class="left" stroke-dasharray="${around}" stroke-dashoffset="${around * (1 - Math.max(0, left) / total)}"/></svg>`);
      ring.replaceChildren(dial,
        h('div', { class: 'timer-side' }, h('div', { class: 'medium' }, words.replace(/\s*\(\d{1,3}\s*min[^)]*\)/i, '')),
          h('div', { class: 'row' },
            h('button', { onClick: () => { paused = !paused; paintRing(); } }, paused ? '▶ Go' : '⏸ Pause'),
            h('button', { class: 'ghost', onClick: () => { left = total; paused = false; paintRing(); } }, '↺ Again'))));
    };
    const finish = (/** @type {boolean} */ all) => { clearInterval(tick); layer.remove(); if (all) localStorage.removeItem(key); resolve(all); };
    const grid = h('div', { class: 'step-grid' });
    const draw = () => grid.replaceChildren(...steps.map((line, i) => {
      const [icon, words] = stepParts(line);
      const ticked = done.has(line);
      return h('button', { class: `step${ticked ? ' done' : ''}${!ticked && steps.slice(0, i).every((s) => done.has(s)) ? ' next' : ''}`, onClick: () => {
        if (ticked) done.delete(line); else done.add(line);
        if (steps.every((s) => done.has(s))) { finish(true); return; }
        localStorage.setItem(key, JSON.stringify({ day, done: [...done] }));
        draw();
        paintRing();
      } }, h('span', { class: 'step-icon' }, icon), h('span', { class: 'step-words' }, words.replace(/\s*\(\d{1,3}\s*min[^)]*\)/i, '')), h('span', { class: 'step-tick' }, ticked ? '✓' : String(i + 1)));
    }));
    draw();
    paintRing();
    const layer = h('div', { class: 'assistant-layer centre' }, h('div', { class: 'sheet steps-sheet' },
      h('div', { class: 'row' }, who ? avatar(who) : '', h('h2', null, nameOfChore(c))), ring, grid,
      h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => finish(false) }, 'Close'), h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: () => finish(true) }, '✓ All done'))));
    document.body.append(layer);
  });
}

/** @param {Chore} c @param {string} day @returns {Promise<boolean>} whether it changed */
async function tickRoutine(c, day) {
  if (!c.done && c.routine && c.routine.steps.length && !(await doSteps(c, day))) return false;
  try {
    /** @type {{ done: boolean, streak: number, extra: number, treat: string | null }} */
    const tick = await api.toggleChore(c.id, day, [/** @type {string} */ (c.memberId)], null);
    if (!tick.done) return true;
    const extra = [tick.extra ? `${tick.extra} extra ${tick.extra === 1 ? 'point' : 'points'}` : '', tick.treat ? `🎁 ${tick.treat}` : ''].filter(Boolean).join(' and ');
    toast(extra ? `🔥 ${tick.streak} in a row! ${extra}` : `Nice one! ${earns(c)}`);
    celebrate();
    return true;
  } catch (e) { toast(/** @type {Error} */ (e).message); return false; }
}

/** Ticks a chore off, or takes the tick back. @param {Chore} c @param {string} day @returns {Promise<boolean>} whether it changed */
export async function tickChore(c, day) {
  if (c.routine) return tickRoutine(c, day);
  /** @type {{ members: string[], points: number[] | null } | null} */
  let did = { members: [], points: null };
  if (!c.done && !ownerOf(c)) {
    if (c.share) did = await askEveryone(c);
    else {
      const who = await askWho(`Who did “${c.title}”?`, c);
      did = who ? { members: [who], points: null } : null;
    }
  }
  if (!did) return false;
  try {
    const { done } = await api.toggleChore(c.id, day, did.members, did.points);
    if (done) toast(`Nice one! ${earns(c)}`);
    return true;
  } catch (e) { toast(/** @type {Error} */ (e).message); return false; }
}

/** Picks up a chore that's anyone's, or puts it back. @param {Chore} c @param {string} day @returns {Promise<boolean>} whether it changed */
export async function pickUpChore(c, day) {
  const who = !c.share && c.pickers.length ? c.pickers[0] : await askWho(`Who’s doing “${c.title}”?`, c);
  if (!who) return false;
  try { await api.pickChore(c.id, day, who); return true; } catch (e) { toast(/** @type {Error} */ (e).message); return false; }
}

/** Everyone's points, most first. @param {string} period @param {Date} day @param {(memberId: string) => void} [open] when someone's tapped */
export async function leaderboard(period, day, open) {
  /** @type {{ memberId: string, points: number, chores: number }[]} */
  const points = await api.chorePoints(dayKey(day), period);
  const rows = (state.status ? state.status.members : []).map((m) => ({ m, ...(points.find((p) => p.memberId === m.grevId) || { points: 0, chores: 0 }) }))
    .sort((a, b) => b.points - a.points || b.chores - a.chores);
  const top = Math.max(1, ...rows.map((r) => r.points));
  return h('div', { class: 'leaderboard' }, ...rows.map((r) => {
    const place = rows.findIndex((x) => x.points === r.points);
    return h(open ? 'button' : 'div', { class: 'leader', ...(open ? { onClick: () => open(r.m.grevId) } : {}) }, h('span', { class: 'rank' }, r.points ? ['🥇', '🥈', '🥉'][place] || `${place + 1}` : ''), avatar(r.m),
      h('span', { class: 'leader-name' }, r.m.name, h('i', { style: { width: `${(r.points / top) * 100}%`, background: r.m.colour } })),
      h('b', null, String(r.points), h('small', null, `${r.chores} ${r.chores === 1 ? 'chore' : 'chores'}`)));
  }));
}
