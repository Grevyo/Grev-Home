// @ts-check
// How a tile looks: chosen by tapping it while the page is being edited, and kept with the page's layout.
import { h, colourPicker } from './ui.js';

/** @typedef {[string, string, [string, string][]]} Choice what it changes, its name, and the values to choose from. The first is standard. */
/** @type {Choice[]} */
const LOOKS = [
  ['text', 'Text size', [['', 'Standard'], ['small', 'Small'], ['large', 'Large'], ['huge', 'Very large']]],
  ['font', 'Lettering', [['', 'Standard'], ['thin', 'Thin'], ['bold', 'Bold'], ['serif', 'Classic'], ['mono', 'Typewriter']]],
  ['align', 'Position', [['', 'Standard'], ['left', 'Left'], ['center', 'Middle'], ['right', 'Right']]],
  ['corners', 'Corners', [['', 'Standard'], ['square', 'Square'], ['round', 'Very round']]],
  ['edge', 'Outline', [['', 'Standard'], ['none', 'None'], ['thin', 'Thin'], ['thick', 'Thick'], ['dashed', 'Dashed'], ['glow', 'Glow']]],
  ['back', 'Background', [['', 'Standard'], ['clear', 'See-through'], ['colour', 'Colour'], ['fade', 'Fading colour']]],
];
/** @type {[string, string][]} */
const SIZES = [['1x1', 'Tiny'], ['2x2', 'Small'], ['4x2', 'Wide'], ['2x4', 'Tall'], ['4x4', 'Large'], ['8x4', 'Full width']];

/** @param {HTMLElement} el @param {Record<string, string>} look */
export function dress(el, look) {
  for (const [what] of LOOKS) el.toggleAttribute(`data-look-${what}`, false);
  for (const [what] of LOOKS) if (look[what]) el.setAttribute(`data-look-${what}`, look[what]);
  el.toggleAttribute('data-look-ink', !!look.ink);
  el.style.setProperty('--tile-ink', look.ink || null);
  el.style.setProperty('--tile-paper', look.paper || '#2355C4');
  el.style.setProperty('--tile-line', look.line || 'var(--accent)');
}

/**
 * Opens a tile's choices, beside the tile so it can be seen changing.
 * @param {HTMLElement} el @param {{ name: string, look: Record<string, string>, size: string, more: Choice[], open?: () => void }} tile
 *   more: the tile's own choices; open: opens the rest of them @param {(look: Record<string, string>, size: string) => void} change
 */
export function chooseLook(el, { name, look, size, more, open }, change) {
  const box = el.getBoundingClientRect();
  const layer = h('div', { class: 'assistant-layer look-layer', onClick: (/** @type {Event} */ e) => { if (e.target === layer) layer.remove(); } });
  if (box.left + box.width / 2 > innerWidth / 2) layer.classList.add('on-left');
  const options = h('div', { class: 'look-options' });
  /** @param {Record<string, string>} next @param {string} [nextSize] */
  const set = (next, nextSize = size) => {
    look = Object.fromEntries(Object.entries(next).filter(([, v]) => v));
    size = nextSize;
    change(look, size);
    draw();
  };
  /** @param {string} title @param {[string, string][]} values @param {string} on @param {(v: string) => void} pick */
  const row = (title, values, on, pick) => h('div', null, h('p', { class: 'muted' }, title),
    h('div', { class: 'choices' }, ...values.map(([v, label]) => h('button', { class: v === on ? 'choice on' : 'choice', onClick: () => pick(v) }, label))));
  /** @param {Choice} choice */
  const choiceRow = ([what, title, values]) => row(title, values, look[what] || '', (v) => set({ ...look, [what]: v }));
  /** @param {string} what @param {string} title */
  const colour = (what, title) => h('div', null, h('p', { class: 'muted' }, title),
    look[what] ? h('button', { class: 'choice', onClick: () => set({ ...look, [what]: '' }) }, '↺ Standard') : '', colourPicker(look[what] || null, (c) => set({ ...look, [what]: c })));
  const draw = () => {
    const top = options.scrollTop;
    options.replaceChildren(...more.map(choiceRow),
      open ? h('button', { onClick: () => { layer.remove(); open(); } }, 'More choices for this tile') : '',
      row('Size', SIZES, size, (v) => set(look, v)), ...LOOKS.map(choiceRow),
      ['colour', 'fade'].includes(look.back) ? colour('paper', 'Background colour') : '',
      ['thin', 'thick', 'dashed', 'glow'].includes(look.edge) ? colour('line', 'Outline colour') : '', colour('ink', 'Text colour'));
    options.scrollTop = top;
  };
  draw();
  layer.append(h('div', { class: 'sheet look-sheet' }, h('h2', null, name), options,
    h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => set({}) }, '↺ Reset'), h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onClick: () => layer.remove() }, 'Done'))));
  document.body.append(layer);
}
