// @ts-check
// One long poll for everything the screen waits on (GET /api/changes): the power button, the volume buttons, a Dot's
// "show this on the screen", and changes to the family's things. Each part says what it wants with onChange.
import { api } from './api.js';

/** @typedef {{ show: number, shown: any, presses: number, sound: any, data: number }} Changes */
/** @typedef {'show' | 'presses' | 'sound' | 'data'} ChangeKind */

/** @type {Map<ChangeKind, ((now: Changes, first: boolean) => void)[]>} */
const listeners = new Map();

/** Calls back when that count goes up, and once at the start (first is true). @param {ChangeKind} kind @param {(now: Changes, first: boolean) => void} fn */
export function onChange(kind, fn) {
  listeners.set(kind, [...(listeners.get(kind) || []), fn]);
}

/** @param {Changes} c @param {ChangeKind} kind @returns {number} */
const count = (c, kind) => (kind === 'sound' ? c.sound.presses : c[kind]);

let started = false;
export async function startChanges() {
  if (started) return;
  started = true;
  /** @type {Changes | null} */
  let seen = null;
  for (;;) {
    try {
      /** @type {Changes} */
      const now = await api.changes(seen);
      for (const [kind, fns] of listeners) {
        if (seen && count(now, kind) <= count(seen, kind)) continue;
        for (const fn of fns) { try { fn(now, !seen); } catch (e) { console.error(e); } }
      }
      seen = now;
    } catch (e) {
      // It has restarted, and only a page it has just given out has its new token.
      if (/** @type {any} */ (e).status === 401) { location.reload(); return; }
      seen = null; // the agent is restarting: its counts start again
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
