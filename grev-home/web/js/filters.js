// @ts-check
// For long lists of things to play: buttons that narrow the list down.
import { h } from './ui.js';

const names = new Intl.DisplayNames(['en-GB'], { type: 'region' });
/** @param {string} code two letters */
export function countryName(code) { try { return names.of(code) || code; } catch { return code; } }
/** @param {string} word */
export const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * A button that says what's chosen, and opens the choices.
 * @param {string} icon @param {string} any what it says when nothing is chosen @param {string} value
 * @param {[string, string][]} options each value and its name @param {(value: string) => void} pick
 */
export function filterButton(icon, any, value, options, pick) {
  const chosen = options.find(([v]) => v === value);
  return h('button', { class: value ? 'choice on' : 'choice', onClick: () => {
    const layer = h('div', { class: 'assistant-layer centre', onClick: (/** @type {Event} */ e) => { if (e.target === layer) layer.remove(); } });
    const choice = (/** @type {string} */ v, /** @type {string} */ name) => h('button', { class: v === value ? 'choice on' : 'choice', onClick: () => { layer.remove(); pick(v); } }, name);
    layer.append(h('div', { class: 'sheet filter-sheet' }, h('div', { class: 'choices' }, choice('', any), ...options.map(([v, name]) => choice(v, name)))));
    document.body.append(layer);
  } }, icon, ' ', chosen ? chosen[1] : any, ' ▾');
}
