// @ts-check
// Chores, shared by the chores page and the home screen's tile: ticking them off, and the leaderboard.
import { api } from './api.js';
import { h, toast, avatar } from './ui.js';
import { state } from './main.js';
import { dayKey } from './cal.js';
import { numberField } from './pickers.js';

/** @typedef {{ id: string, title: string, memberId: string | null, points: number, repeat: string, days: number[] | null, dueDay: string | null, rota: string[] | null,
 *   treat: string | null, category: string | null, for: 'child' | 'adult' | null, share: 'each' | 'split' | 'choose' | null,
 *   times: number | null, anytime: boolean, people: string[] | null }} MadeChore */
/** @typedef {MadeChore & { done: boolean, doneBy: string[], pickers: string[], doneBefore: number }} Chore a chore on a day */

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

/** Ticks a chore off, or takes the tick back. @param {Chore} c @param {string} day @returns {Promise<boolean>} whether it changed */
export async function tickChore(c, day) {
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
