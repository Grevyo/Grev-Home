// @ts-check
// How a tile looks: chosen by holding it, and kept with the page's layout.
import { h, colourPicker, openKeyboard } from './ui.js';
import { openEmojiSheet } from './emoji.js';
import { motionAllowed, playTile } from './tile-moments.js';

/** @typedef {[string, string, [string, string][] | ((now: string) => Promise<string | null>), ('many' | ((v: string) => string))?]} Choice
 *   what it changes, its name, and the values to choose from (the first is standard), or something that asks; then 'many' if several
 *   can be chosen (kept with commas between, and none is the first), or how to show what was answered */
/** An emoji as it's kept with a look, and back again. @param {string} emoji */
const emojiCode = (emoji) => [...emoji].map((c) => (c.codePointAt(0) || 0).toString(16)).join('-');
/** @param {string} code */
export const emojiOf = (code) => { try { return String.fromCodePoint(...code.split('-').map((c) => parseInt(c, 16))); } catch { return ''; } };
/** @type {Choice} */
export const TITLE_CHOICE = ['title', 'Name', (now) => new Promise((resolve) => openKeyboard({ title: 'What to call it', value: now, maxLength: 40, onDone: (v) => resolve(v.trim()), onCancel: () => resolve(null) })), (v) => v];
/** @type {Choice} */
export const EMOJI_CHOICE = ['emoji', 'Your own symbol', (now) => new Promise((resolve) => openEmojiSheet('Pick a symbol', now ? emojiOf(now) : '', (e) => resolve(emojiCode(e)))), emojiOf];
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
  if (el.classList.contains('tile')) el.dataset.animation = look.animation || '';
  for (const [what] of LOOKS) el.toggleAttribute(`data-look-${what}`, false);
  for (const [what] of LOOKS) if (look[what]) el.setAttribute(`data-look-${what}`, look[what]);
  el.toggleAttribute('data-look-ink', !!look.ink);
  el.style.setProperty('--tile-ink', look.ink || null);
  el.style.setProperty('--tile-paper', look.paper || '#2355C4');
  el.style.setProperty('--tile-line', look.line || 'var(--accent)');
}

/**
 * Opens a tile's choices, with the tile beside them so it can be seen changing.
 * @param {HTMLElement} el @param {{ name: string, look: Record<string, string>, size: string, own: Choice[] | ((look: Record<string, string>) => Choice[]), only?: string[], groups?: Record<string, string[]>, rest?: string }} tile
 *   size: '' when it can't change; own: the tile's own choices; only: which of the standard ones it has;
 *   groups: headings, and what goes under each; rest: a heading to come first, for the tile's own that aren't in any (they go with its appearance without one)
 * @param {(look: Record<string, string>, size: string) => Record<string, string> | void} change can answer with another look to carry on with
 * @param {() => void} closed
 */
export function chooseLook(el, { name, look, size, own, only, groups, rest }, change, closed) {
  const looks = LOOKS.filter(([what]) => !only || only.includes(what));
  let refresh = 0;
  const close = () => { clearTimeout(refresh); changes.disconnect(); layer.remove(); closed(); };
  const layer = h('div', { class: 'assistant-layer look-layer', onClick: (/** @type {Event} */ e) => { if (e.target === layer) close(); } });
  const preview = h('div', { class: 'look-preview' });
  /** Shows the tile as it is now, made to fit. */
  const show = () => {
    clearTimeout(refresh);
    refresh = 0;
    const copy = /** @type {HTMLElement} */ (el.cloneNode(true));
    copy.querySelectorAll('.tile-edit, .tile-size, .tile-move, .tile-moment, .passing .moment').forEach((x) => x.remove());
    copy.classList.remove('pressed', 'dragging'); // or it changes size
    Object.assign(copy.style, { width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px` });
    const frame = h('div', null, copy);
    preview.replaceChildren(frame);
    const [room, size] = [preview.getBoundingClientRect(), copy.getBoundingClientRect()];
    frame.style.transform = `translate(-50%, -50%) scale(${Math.min(1, room.width / size.width, room.height / size.height)})`;
  };
  const options = h('div', { class: 'look-options' });
  const isTile = el.hasAttribute('data-tile');
  const replay = () => {
    const sample = preview.querySelector('.tile');
    if (sample instanceof HTMLElement) playTile(sample);
  };
  /** @param {Record<string, string>} next @param {string} [nextSize] */
  const set = (next, nextSize = size) => {
    look = Object.fromEntries(Object.entries(next).filter(([, v]) => v));
    size = nextSize;
    look = change(look, size) || look;
    draw();
    show();
    if (isTile) replay();
  };
  /** @param {string} title @param {[string, string][]} values @param {string} on @param {(v: string) => void} pick */
  const row = (title, values, on, pick) => h('div', null, h('p', { class: 'muted' }, title),
    h('div', { class: 'choices' }, ...values.map(([v, label]) => h('button', { class: v === on ? 'choice on' : 'choice', onClick: () => pick(v) }, label))));
  /** @param {Choice} choice */
  const choiceRow = ([what, title, values, how]) => {
    if (typeof values === 'function') {
      return h('div', null, h('p', { class: 'muted' }, title), h('div', { class: 'choices' }, h('button', { class: 'choice', onClick: async () => {
        const v = await values(look[what] || '');
        if (v !== null && layer.isConnected) set({ ...look, [what]: v });
      } }, !look[what] ? 'Choose…' : typeof how === 'function' ? `${how(look[what])}  ✏️` : '✓ Chosen. Change…'),
        look[what] ? h('button', { onClick: () => set({ ...look, [what]: '' }) }, 'Clear') : ''));
    }
    if (how !== 'many') return row(title, values, look[what] || values[0][0], (v) => set({ ...look, [what]: v }));
    const on = look[what] ? look[what].split(',') : [];
    return h('div', null, h('p', { class: 'muted' }, title), h('div', { class: 'choices' }, ...values.map(([v, label]) => h('button', { class: (v ? on.includes(v) : !on.length) ? 'choice on' : 'choice',
      onClick: () => set({ ...look, [what]: !v ? '' : (on.includes(v) ? on.filter((x) => x !== v) : [...on, v]).join(',') }) }, label))));
  };
  /** @param {string} what @param {string} title */
  const colour = (what, title) => h('div', null, h('p', { class: 'muted' }, title),
    look[what] ? h('button', { class: 'choice', onClick: () => set({ ...look, [what]: '' }) }, '↺ Standard') : '', colourPicker(look[what] || null, (c) => set({ ...look, [what]: c })));
  const expanded = new Set(groups ? [rest || Object.keys(groups)[0]] : []);
  /** @param {string} label @param {(Node | string)[]} rows */
  const section = (label, rows) => {
    const details = /** @type {HTMLDetailsElement} */ (h('details', { class: 'look-group', open: expanded.has(label) },
      h('summary', null, label), ...rows));
    details.addEventListener('toggle', () => {
      if (!details.isConnected) return;
      if (details.open) expanded.add(label); else expanded.delete(label);
    });
    return details;
  };
  const draw = () => {
    const top = options.scrollTop;
    const choices = typeof own === 'function' ? own(look) : own;
    const appearance = [
      size ? row('Size', SIZES, size, (v) => set(look, v)) : '', ...looks.map(choiceRow),
      [look.back, look.behind].some((b) => b === 'colour' || b === 'fade') ? colour('paper', 'Background colour') : '',
      ['thin', 'thick', 'dashed', 'glow'].includes(look.edge) ? colour('line', 'Outline colour') : '', colour('ink', 'Text colour')];
    const loose = groups ? choices.filter(([id]) => !Object.values(groups).some((keys) => keys.includes(id))).map(choiceRow) : [];
    const animation = h('div', { class: 'tile-animation-choice' },
      row('Animation', [['', 'Animated'], ['often', 'Often'], ['off', 'Off']], look.animation || '', (animation) => set({ ...look, animation })),
      !motionAllowed() ? h('p', { class: 'muted' }, 'Reduced motion is on. Animations are paused.') :
        look.animation === 'off' ? '' : h('button', { class: 'ghost', onClick: () => { show(); replay(); } }, '▶ Replay'));
    options.replaceChildren(isTile ? animation : '', ...(groups ? [
      ...(rest && loose.length ? [section(rest, loose)] : []),
      ...Object.entries(groups).flatMap(([name, keys]) => {
        const rows = choices.filter(([id]) => keys.includes(id)).map(choiceRow);
        return rows.length ? [section(name, rows)] : [];
      }),
      section('Appearance', [...(rest ? [] : loose), ...appearance]),
    ] : [...choices.map(choiceRow), ...appearance]));
    options.scrollTop = top;
  };
  draw();
  layer.append(h('div', { class: 'sheet look-sheet' }, h('h2', null, name), h('div', { class: 'look-body' }, preview, options),
    h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => set({}) }, '↺ Reset'), h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onClick: close }, 'Done'))));
  document.body.append(layer);
  show();
  if (isTile) replay();
  // What the tile shows can load later.
  const changes = new MutationObserver(() => {
    if (!layer.isConnected) changes.disconnect();
    else if (preview.getAnimations({ subtree: true }).some(a => a.playState === 'running')) {
      // A clock tick or late response mustn't interrupt a replay or get lost.
      if (!refresh) refresh = window.setTimeout(() => { if (layer.isConnected) show(); }, 2500);
    } else show();
  });
  changes.observe(el, { childList: true, characterData: true, subtree: true });
}
