// @ts-check
// Chores, shared by the chores page and the home screen's tile: ticking them off, and the leaderboard.
import { api } from './api.js';
import { h, toast, avatar } from './ui.js';
import { state } from './main.js';
import { dayKey } from './cal.js';

/** @typedef {{ id: string, title: string, memberId: string | null, points: number, repeat: string, weekday: number | null, done: boolean, doneBy: string | null,
 *   rota: string[] | null, treat: string | null, picked: boolean, dueDay: string | null }} Chore */

/** @type {[string, string][]} */
export const PERIODS = [['day', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['all', 'All time']];

/** What a chore earns. @param {Chore} c */
export const earns = (c) => [c.points ? `${c.points} ${c.points === 1 ? 'pt' : 'pts'}` : '', c.treat ? `🎁 ${c.treat}` : ''].filter(Boolean).join(' · ');

/** Whoever unlocked, or who they say when it's the family. @param {string} title @returns {Promise<string | null>} */
function askWho(title) {
  if (state.member) return Promise.resolve(state.member.grevId);
  return new Promise((resolve) => {
    const layer = h('div', { class: 'assistant-layer centre' });
    const pick = (/** @type {string | null} */ id) => () => { layer.remove(); resolve(id); };
    layer.append(h('div', { class: 'sheet' }, h('h2', null, title),
      h('div', { class: 'who-choices' }, ...(state.status ? state.status.members : []).map((m) => h('button', { class: 'member', onClick: pick(m.grevId) }, avatar(m, true), m.name))),
      h('button', { class: 'ghost', onClick: pick(null) }, 'Cancel')));
    document.body.append(layer);
  });
}

/** Ticks a chore off, or takes the tick back. @param {Chore} c @param {string} day @returns {Promise<boolean>} whether it changed */
export async function tickChore(c, day) {
  const who = c.done || c.memberId ? null : await askWho(`Who did “${c.title}”?`);
  if (!c.done && !c.memberId && !who) return false;
  try {
    const { done } = await api.toggleChore(c.id, day, who);
    if (done) toast(`Nice one! ${earns(c)}`);
    return true;
  } catch (e) { toast(/** @type {Error} */ (e).message); return false; }
}

/** Picks up a chore that's anyone's, or puts it back. @param {Chore} c @param {string} day @returns {Promise<boolean>} whether it changed */
export async function pickUpChore(c, day) {
  const who = c.picked ? null : await askWho(`Who’s doing “${c.title}”?`);
  if (!c.picked && !who) return false;
  try { await api.pickChore(c.id, day, who); return true; } catch (e) { toast(/** @type {Error} */ (e).message); return false; }
}

/** Everyone's points, most first. @param {string} period @param {Date} day */
export async function leaderboard(period, day) {
  /** @type {{ memberId: string, points: number, chores: number }[]} */
  const points = await api.chorePoints(dayKey(day), period);
  const rows = (state.status ? state.status.members : []).map((m) => ({ m, ...(points.find((p) => p.memberId === m.grevId) || { points: 0, chores: 0 }) }))
    .filter((r) => r.chores || r.m.role === 'child').sort((a, b) => b.points - a.points || b.chores - a.chores);
  const top = Math.max(1, ...rows.map((r) => r.points));
  return h('div', { class: 'leaderboard' }, ...(rows.length ? rows.map((r) => {
    const place = rows.findIndex((x) => x.points === r.points);
    return h('div', { class: 'leader' }, h('span', { class: 'rank' }, r.points ? ['🥇', '🥈', '🥉'][place] || `${place + 1}` : ''), avatar(r.m),
      h('span', { class: 'leader-name' }, r.m.name, h('i', { style: { width: `${(r.points / top) * 100}%`, background: r.m.colour } })),
      h('b', null, String(r.points), h('small', null, `${r.chores} ${r.chores === 1 ? 'chore' : 'chores'}`)));
  }) : [h('p', { class: 'muted' }, 'No chores done yet.')]));
}
