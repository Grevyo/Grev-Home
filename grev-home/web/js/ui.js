// @ts-check
// Small UI helpers: element builder, toast, on-screen keyboard and PIN pad (the screen has no keyboard).
import { feel } from './feel.js';

/**
 * Build an element. Attributes starting with "on" become event listeners.
 * @param {string} tag
 * @param {Record<string, any> | null} [attrs]
 * @param {...(Node | string | number | null | undefined | false)} children
 * @returns {HTMLElement}
 */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
      if (key === 'onClick') el.dataset.press = '';
    }
    else if (key === 'class') el.className = value;
    else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

// What counts as a tap. The browser gives up on one when a finger moves 15 px, which on the tablet's sharp screen is
// under 1.5 mm, when it's held for half a second, and when two fingers overlap while typing. The button had lit up by
// then, but nothing happened. So taps on buttons are worked out here, from the size of the screen.
//
// Scrolling never taps. The touchscreen can lose a finger for a moment during a scroll, and either half of the touch
// would open whatever is under it: so a quick touch waits a moment to see whether it carries on, and one that starts
// just after a scroll, where that ended, taps nothing. Times are when the finger did it, not when a busy page noticed.
const TAPPABLE = 'button, a, [data-press]';
const KEYS = '.pinpad .grid, .keyboard .keys';
const LISTEN = { capture: true, passive: true };
const share = (/** @type {number} */ part, /** @type {number} */ least) => Math.min(60, Math.max(least, Math.min(screen.width, screen.height) * part));
/** How far a finger may move and still tap: about 5 mm, or 3 mm once the page has moved with it. */
const slop = () => share(0.03, 15);
const slopScrolled = () => share(0.016, 12);
const HOLD_MS = 1500; // longer isn't a tap, except on keys
const BREAK_MS = 70; // a finger lost for less than this never left
/** @typedef {{ x: number, y: number, lastX: number, lastY: number, at: number, target: Element | null, button: HTMLElement | null, key: boolean, far: number, scrolled: boolean, off: boolean, typed: boolean }} Finger */
/** @type {Map<number, Finger>} */
const fingers = new Map();
/** The end of the last scroll, and whether the browser's own clicks count. */
const touch = { x: 0, y: 0, lifted: -5000, rolling: -5000, taps: true };
/** @type {{ finger: Finger, at: number, timer: number } | null} */
let waiting = null;
/** How much bigger something is drawn than its own sizes say (see --zoom in app.css): places on the screen are divided by it. @param {Element} el @returns {number} */
export const zoomOf = (el) => /** @type {any} */ (el).currentCSSZoom || 1;

/** @param {Finger} finger */
function tap(finger) {
  const { x: clientX, y: clientY } = finger;
  // Something redrawn while the finger was on it: what's there now is what was meant. (A key is still that key.)
  const target = finger.target && (finger.key || finger.target.isConnected) ? finger.target : document.elementFromPoint(clientX, clientY);
  if (!target) return;
  const typing = document.activeElement;
  if (typing instanceof HTMLElement && typing.matches('input, textarea') && !typing.contains(target)) typing.blur();
  touch.taps = true;
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, detail: 1, clientX, clientY }));
}

window.addEventListener('pointerdown', () => { touch.taps = true; }, LISTEN); // a mouse, or a touch until it's looked at just below
window.addEventListener('touchstart', (e) => {
  const now = e.timeStamp;
  if (e.touches.length === e.changedTouches.length) fingers.clear(); // none were down: forget any that were lost
  for (const t of e.changedTouches) {
    const target = t.target instanceof Element ? t.target : null;
    const button = /** @type {HTMLElement | null} */ (target && target.closest(TAPPABLE));
    /** @type {Finger} */
    let finger = { x: t.clientX, y: t.clientY, lastX: t.clientX, lastY: t.clientY, at: now, target, button, key: !!button && !!button.closest(KEYS), far: 0, scrolled: false, typed: false,
      off: now - touch.rolling < 200 || (now - touch.lifted < 250 && Math.hypot(t.clientX - touch.x, t.clientY - touch.y) < 150) };
    if (waiting) {
      const { finger: before, at, timer } = waiting;
      const back = now - at < BREAK_MS && Math.hypot(t.clientX - before.lastX, t.clientY - before.lastY) < 250;
      clearTimeout(timer);
      waiting = null;
      if (back) finger = Object.assign(before, { lastX: t.clientX, lastY: t.clientY, far: Math.max(before.far, Math.hypot(t.clientX - before.x, t.clientY - before.y)) });
      else tap(before);
    }
    // Typing fast, the next key goes down before the last one's let go: that one counts now, so they stay in order.
    if (finger.key) for (const f of fingers.values()) if (f.key && !f.off && !f.typed) { f.typed = true; tap(f); }
    fingers.set(t.identifier, finger);
  }
  // Two fingers together zoom, unless they're typing.
  if (fingers.size > 1 && ![...fingers.values()].every((f) => f.key)) for (const f of fingers.values()) f.off = true;
  touch.taps = [...fingers.values()].every((f) => !f.off || f.key);
}, LISTEN);

/** @param {TouchEvent} e */
function follow(e) {
  for (const t of e.changedTouches) {
    const f = fingers.get(t.identifier);
    if (f) Object.assign(f, { lastX: t.clientX, lastY: t.clientY, far: Math.max(f.far, Math.hypot(t.clientX - f.x, t.clientY - f.y)) });
  }
}
window.addEventListener('touchmove', follow, LISTEN);
window.addEventListener('scroll', (e) => {
  const on = [...fingers.values()].filter((f) => e.target instanceof Node && f.target && e.target.contains(f.target));
  for (const f of on) f.scrolled = true;
  if (on.length || e.timeStamp - touch.rolling < 200) touch.rolling = e.timeStamp; // still rolling after it's let go
}, LISTEN);

window.addEventListener('touchend', (e) => {
  follow(e);
  for (const t of e.changedTouches) {
    const f = fingers.get(t.identifier);
    if (!f) continue;
    fingers.delete(t.identifier);
    if (f.typed) { if (e.cancelable) e.preventDefault(); continue; } // it's counted already
    const box = f.key && f.button ? f.button.getBoundingClientRect() : null;
    const onKey = !!box && f.lastX >= box.left && f.lastX <= box.right && f.lastY >= box.top && f.lastY <= box.bottom;
    const still = onKey || f.far <= (f.scrolled ? slopScrolled() : slop());
    if (!still || f.scrolled) Object.assign(touch, { x: f.lastX, y: f.lastY, lifted: e.timeStamp, rolling: f.scrolled ? e.timeStamp : touch.rolling });
    else if (f.off) Object.assign(touch, { x: f.lastX, y: f.lastY, lifted: e.timeStamp });
    const taps = still && !f.off && (f.key || e.timeStamp - f.at < HOLD_MS);
    if (!taps) touch.taps = false;
    if (taps && !f.button) continue; // the browser sees to anything that isn't a button
    if (e.cancelable) e.preventDefault(); // it's tapped here, or not at all
    if (!taps || (f.button instanceof HTMLButtonElement && f.button.disabled)) continue;
    if (f.key || e.timeStamp - f.at > 150) tap(f); // nothing to wait for
    else waiting = { finger: f, at: e.timeStamp, timer: window.setTimeout(() => {
      waiting = null;
      if (!f.scrolled || touch.rolling - e.timeStamp < 30) tap(f); // a short flick leaves the page rolling
    }, BREAK_MS) };
  }
}, { capture: true, passive: false });
window.addEventListener('touchcancel', (e) => { for (const t of e.changedTouches) fingers.delete(t.identifier); touch.taps = false; }, LISTEN);
window.addEventListener('click', (e) => { if (!touch.taps && e.detail) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
// A soft tick for a real tap (the scrolls stopped just above never get here). Minimising makes its own sound.
window.addEventListener('click', (e) => {
  const hit = e.detail && e.target instanceof Element ? e.target.closest(TAPPABLE) : null;
  if (hit && !(hit instanceof HTMLButtonElement && hit.disabled)) feel.tap();
}, true);
/** For something that was held: letting go of it doesn't tap what's there. */
export function dontTap() {
  touch.taps = false;
  for (const f of fingers.values()) f.off = true;
}

// Touch feedback: whatever is pressed lights up straight away and stays lit long enough to see, even on a quick
// tap (the browser's own :active state is too brief on a touchscreen).
const PRESS_MIN_MS = 140;
window.addEventListener('pointerdown', (e) => {
  const target = /** @type {HTMLElement | null} */ (e.target instanceof Element ? e.target.closest('button, a, [data-press]') : null);
  // A pop-up closes when it's tapped outside, but it isn't a button: lit up, all of it would shrink.
  if (!target || target.matches('.assistant-layer') || (target instanceof HTMLButtonElement && target.disabled)) return;
  const since = performance.now();
  target.classList.add('pressed');
  const release = () => {
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
    setTimeout(() => target.classList.remove('pressed'), Math.max(0, PRESS_MIN_MS - (performance.now() - since)));
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
}, { passive: true });

/** A message at the bottom, with a button to undo it or the like: that stays a little longer. @param {string} message @param {{ label: string, run: () => void }} [action] */
export function toast(message, action) {
  const el = /** @type {HTMLElement} */ (document.getElementById('toast'));
  el.replaceChildren(message, action ? h('button', { onClick: () => { el.classList.remove('show'); action.run(); } }, action.label) : '');
  el.classList.add('show');
  clearTimeout(Number(el.dataset.timer));
  el.dataset.timer = String(setTimeout(() => el.classList.remove('show'), action ? 9000 : 3200));
}

/** @param {{ name: string, colour: string }} member @param {boolean} [big] */
export function avatar(member, big) {
  return h('span', { class: big ? 'avatar big' : 'avatar', style: { background: member.colour } },
    (member.name || '?').trim().charAt(0).toUpperCase());
}

/** Across like a rainbow, red to pink, and down from light to dark. Browns and greys are last. */
const COLOURS = [
  '#FF8A84', '#FFA873', '#FFC266', '#FBE38A', '#C9E87E', '#8CEDBB', '#7BE3D8', '#8ADFFF', '#8FA5FF', '#B79BFA', '#EE9ADF', '#FF9DB0',
  '#F0443E', '#F4713D', '#FF9F1C', '#F7D046', '#A3C636', '#3EE08F', '#14B8A6', '#2FC7FF', '#4C6FFF', '#8B5CF6', '#E055C8', '#FF5C7A',
  '#D92D3A', '#E0591B', '#B7791F', '#D4A914', '#7FA91F', '#1F9D55', '#14998C', '#0E8FC4', '#2355C4', '#6A3BD6', '#BC35A4', '#DB3557',
  '#961C26', '#9E3D10', '#855510', '#8A6D0B', '#55731A', '#14693A', '#0C665E', '#0E7490', '#1A3C8C', '#5B34B5', '#7F2270', '#9D174D',
  '#E0C9B4', '#C7A283', '#A67C5B', '#8D6E63', '#6D4C41', '#4A3429', '#CBD5E1', '#A3AEBD', '#7E8A9C', '#64748B', '#475569', '#2F3A4A',
];

/** Every colour to choose from, for people, calendars and events. @param {string | null} current @param {(colour: string) => void} pick */
export function colourPicker(current, pick) {
  const chosen = (current || '').toUpperCase();
  const box = h('div', { class: 'colours' });
  const paint = (/** @type {string} */ on) => box.replaceChildren(...COLOURS.map((c) => h('button', {
    class: c === on ? 'selected' : '', style: { background: c }, 'aria-label': c, onClick: () => { paint(c); pick(c); },
  })));
  paint(chosen);
  return box;
}

/**
 * For a form in parts: they're listed down the left, and the one that's open is beside them, so nothing moves.
 * @param {HTMLElement} form @param {() => void} paint draws the form again @param {string} open the part that's open first
 */
export function folds(form, paint, open) {
  /** @type {(Node | string | null)[]} */
  let shown = [];
  /** One part: its name and what's chosen. @param {string} id @param {string} icon @param {string} name @param {string | Node} chosen @param {(Node | string | null)[]} content */
  const part = (id, icon, name, chosen, ...content) => {
    if (open === id) shown = content;
    return h('button', { class: open === id ? 'fold on' : 'fold', onClick: () => { open = id; paint(); } },
      h('span', null, icon), h('span', { class: 'fold-name' }, h('b', null, name), h('span', { class: 'chosen' }, chosen)));
  };
  /** Opens a part the next time the form is drawn. @param {string} id */
  part.open = (id) => { open = id; };
  /** Draws the form. @param {Node | string} top @param {(Node | string)[]} parts @param {Node} bottom */
  part.show = (top, parts, bottom) => {
    if (!parts.some((x) => x instanceof Element && x.classList.contains('on'))) { open = ''; shown = []; }
    const scrolled = form.querySelector('.fold-list')?.scrollTop || 0;
    form.replaceChildren(top, h('div', { class: 'folds' }, h('div', { class: 'fold-list' }, ...parts), h('div', { class: 'fold-open' }, ...shown)), bottom);
    /** @type {Element} */ (form.querySelector('.fold-list')).scrollTop = scrolled;
  };
  return part;
}

const overlay = () => /** @type {HTMLElement} */ (document.getElementById('overlay'));

export function closeOverlay() { overlay().replaceChildren(); }

const rows = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', "'"],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '-'],
];
const symbols = [
  ['!', '@', '#', '$', '%', '&', '*', '(', ')', '?'],
  ['+', '=', '/', '\\', '_', ':', ';', '"', '<', '>'],
  ['[', ']', '{', '}', '~', '^', '|', '`', '€', '£'],
];

/** What was last copied on the keyboard, kept here too in case the system clipboard can't be used. */
let clipboard = '';
/** @param {string} text */
function setClipboard(text) {
  clipboard = text;
  if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
}
/** The system clipboard, if it answers quickly, or what was copied here. @returns {Promise<string>} */
async function getClipboard() {
  if (!navigator.clipboard || !navigator.clipboard.readText) return clipboard;
  const quick = new Promise((resolve) => { setTimeout(() => resolve(''), 400); });
  const text = await Promise.race([navigator.clipboard.readText().catch(() => ''), quick]);
  return typeof text === 'string' && text ? text : clipboard;
}

/** Where each character (an emoji with its skin tone counts as one) starts and ends in a string. @param {string} s */
function edges(s) {
  /** @type {number[]} */
  const at = [0];
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    for (const { index, segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)) at.push(index + segment.length);
  } else {
    let i = 0;
    for (const ch of s) at.push((i += ch.length));
  }
  return at;
}
/** The character edge one step left (by < 0) or right of pos, so the cursor never lands inside an emoji. @param {string} s @param {number} pos @param {number} by */
function step(s, pos, by) {
  const at = edges(s);
  return by < 0 ? [...at].reverse().find((e) => e < pos) ?? 0 : at.find((e) => e > pos) ?? s.length;
}
/** The last character edge at or before n, for cutting text to fit without splitting an emoji. @param {string} s @param {number} n */
function cutAt(s, n) {
  return n >= s.length ? s.length : [...edges(s)].reverse().find((e) => e <= n) ?? 0;
}

/**
 * Show the on-screen keyboard.
 * @param {{ value?: string, password?: boolean, maxLength?: number, onDone: (value: string) => void, onCancel?: () => void, title?: string, multiline?: boolean }} options
 */
export function openKeyboard(options) {
  let value = options.value || '';
  let caret = value.length;
  let all = false; // everything selected: typing replaces it, Copy and Cut take it
  let shift = false;
  let symbolMode = false;
  const preview = h('div', { class: options.multiline ? 'preview field focused multi' : 'preview field focused' });
  const keysHost = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
  const shown = (/** @type {string} */ s) => (options.password ? '•'.repeat(s.length) : s);

  const updatePreview = () => {
    preview.classList.toggle('placeholder', !value);
    if (!value) { preview.textContent = options.title || ''; return; }
    preview.replaceChildren(...(all ? [h('span', { class: 'sel' }, shown(value))]
      : [shown(value.slice(0, caret)), h('span', { class: 'caret' }), shown(value.slice(caret))]));
  };
  /** Puts text in at the cursor, or in place of everything when it's all selected. @param {string} text */
  const insert = (text) => {
    if (all) { value = ''; caret = 0; all = false; }
    const room = options.maxLength ? options.maxLength - value.length : text.length;
    const add = text.slice(0, cutAt(text, Math.max(0, room)));
    value = value.slice(0, caret) + add + value.slice(caret);
    caret += add.length;
    updatePreview();
  };
  /** @param {string} ch */
  const type = (ch) => {
    insert(shift ? ch.toUpperCase() : ch);
    if (shift) { shift = false; render(); }
  };
  const erase = () => {
    if (all) { value = ''; caret = 0; all = false; } else if (caret > 0) { const from = step(value, caret, -1); value = value.slice(0, from) + value.slice(caret); caret = from; }
    updatePreview();
  };
  /** @param {number} by */
  const move = (by) => { caret = all ? (by < 0 ? 0 : value.length) : step(value, caret, by); all = false; updatePreview(); };
  const copy = () => { if (!options.password && value) { setClipboard(value); toast('Copied'); } };
  const edit = h('div', { class: 'keys edit' },
    h('button', { class: 'wide', 'aria-label': 'Move left', onClick: () => move(-1) }, '◀'),
    h('button', { class: 'wide', 'aria-label': 'Move right', onClick: () => move(1) }, '▶'),
    h('button', { class: 'wide', onClick: () => { all = !!value; updatePreview(); } }, 'Select all'),
    options.password ? '' : h('button', { class: 'wide', onClick: copy }, 'Copy'),
    options.password ? '' : h('button', { class: 'wide', onClick: () => { if (!value) return; copy(); value = ''; caret = 0; all = false; updatePreview(); } }, 'Cut'),
    h('button', { class: 'wide', onClick: async () => { const text = await getClipboard(); if (text) insert(options.multiline ? text : text.replace(/\s*\n\s*/g, ' ')); else toast('Nothing copied yet'); } }, 'Paste'),
    h('button', { class: 'wide', onClick: () => { value = ''; caret = 0; all = false; updatePreview(); } }, 'Clear'));
  const render = () => {
    const layout = symbolMode ? [rows[0], ...symbols] : rows;
    keysHost.replaceChildren(
      edit,
      ...layout.map((row) => h('div', { class: 'keys' },
        ...row.map((ch) => h('button', { onClick: () => type(ch) }, shift ? ch.toUpperCase() : ch)))),
      h('div', { class: 'keys' },
        h('button', { class: 'wide', onClick: () => { shift = !shift; render(); } }, shift ? '⇧ ON' : '⇧'),
        h('button', { class: 'wide', onClick: () => { symbolMode = !symbolMode; render(); } }, symbolMode ? 'abc' : '#+='),
        h('button', { class: 'space', onClick: () => type(' ') }, 'space'),
        options.multiline ? h('button', { class: 'wide', onClick: () => insert('\n') }, '↵ New line') : '',
        h('button', { class: 'wide', onClick: erase }, '⌫'),
        h('button', { class: 'wide ghost', onClick: () => { closeOverlay(); options.onCancel && options.onCancel(); } }, 'Cancel'),
        h('button', { class: 'wide primary', onClick: () => { closeOverlay(); options.onDone(value); } }, 'Done')),
    );
  };
  render();
  updatePreview();
  overlay().replaceChildren(h('div', { class: 'keyboard' }, preview, keysHost));
}

/**
 * A tappable text field that opens the on-screen keyboard.
 * @param {{ value?: string, placeholder: string, password?: boolean, maxLength?: number, onChange?: (value: string) => void, multiline?: boolean }} options
 * @returns {{ el: HTMLElement, get: () => string, set: (v: string) => void }}
 */
export function textField(options) {
  let value = options.value || '';
  const el = h('button', { class: options.multiline ? 'field multi' : 'field', type: 'button' });
  const paint = () => {
    el.textContent = value ? (options.password ? '•'.repeat(value.length) : value) : options.placeholder;
    el.classList.toggle('placeholder', !value);
  };
  el.addEventListener('click', () => openKeyboard({
    value,
    password: options.password,
    multiline: options.multiline,
    maxLength: options.maxLength,
    title: options.placeholder,
    onDone: (v) => { value = v; paint(); options.onChange && options.onChange(v); },
  }));
  paint();
  return { el, get: () => value, set: (v) => { value = v; paint(); } };
}

/**
 * Show a PIN pad. Resolves with the PIN, or null if cancelled.
 * @param {{ title: string, check?: (pin: string) => Promise<string | null>, length?: number }} options
 *   check returns an error message to show, or null when the PIN is accepted. With a length, the last digit submits it.
 * @returns {Promise<string | null>}
 */
export function openPinPad(options) {
  return new Promise((resolve) => {
    let pin = '';
    const dots = h('div', { class: 'dots' });
    const error = h('div', { class: 'error' });
    const min = options.length || 4;
    const max = options.length || 8;
    let checking = false;
    const paint = () => dots.replaceChildren(...Array.from({ length: Math.max(min, pin.length) }, (_, i) => h('i', { class: i < pin.length ? 'on' : '' })));
    /** Without a length, any digit from the fourth could be the last one, so it tries quietly. */
    const tryOut = async () => {
      const typed = pin;
      if (!options.check || typed.length < min || await options.check(typed) || !grid.isConnected) return;
      closeOverlay();
      resolve(typed);
    };
    const submit = async () => {
      if (pin.length < min) { error.textContent = `Enter at least ${min} digits.`; return; }
      if (checking) return;
      if (options.check) {
        checking = true;
        const problem = await options.check(pin);
        checking = false;
        if (problem) { error.textContent = problem; pin = ''; paint(); feel.no(); return; }
      }
      closeOverlay();
      resolve(pin);
    };
    /** @param {string} d */
    const press = (d) => {
      if (checking || pin.length >= max) return;
      pin += d; error.textContent = ''; paint();
      if (options.length && pin.length === max) submit(); else if (!options.length) tryOut();
    };
    const grid = h('div', { class: 'grid' },
      ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => h('button', { onClick: () => press(d) }, d)),
      h('button', { class: 'ghost', onClick: () => { if (!checking) { pin = pin.slice(0, -1); paint(); } } }, '⌫'),
      h('button', { onClick: () => press('0') }, '0'),
      options.length ? '' : h('button', { class: 'primary', onClick: submit }, '✓'));
    paint();
    overlay().replaceChildren(h('div', { class: 'pinpad' },
      h('h2', null, options.title), dots, error, grid,
      h('button', { class: 'ghost', onClick: () => { closeOverlay(); resolve(null); } }, 'Cancel')));
  });
}

/**
 * Ask for a password on the keyboard. Resolves with it, or null if cancelled.
 * @param {{ title: string, check?: (password: string) => Promise<string | null> }} options
 * @returns {Promise<string | null>}
 */
function openPassword(options) {
  return new Promise((resolve) => {
    const ask = () => openKeyboard({
      title: options.title, password: true, maxLength: 64,
      onCancel: () => resolve(null),
      onDone: async (typed) => {
        const value = typed.trim();
        const problem = !value ? 'Type the password.' : options.check ? await options.check(value) : null;
        if (problem) { toast(problem); feel.no(); ask(); return; }
        feel.yes();
        resolve(value);
      },
    });
    ask();
  });
}

/**
 * Ask a member for their PIN or password, whichever they chose.
 * @param {{ pinKind?: string | null }} member @param {string} title @param {(pin: string) => Promise<string | null>} check
 */
export function askPin(member, title, check) {
  return member.pinKind === 'words' ? openPassword({ title, check })
    : openPinPad({ title, check, length: member.pinKind ? Number(member.pinKind) : undefined }).then((pin) => {
      if (pin) member.pinKind = String(pin.length); // an old PIN, from before its length was kept
      if (pin) feel.yes();
      return pin;
    });
}

/**
 * Choose a new PIN (4, 6 or 8 digits) or password, entered twice. Resolves with it, or null if cancelled.
 * @returns {Promise<string | null>}
 */
export async function choosePin() {
  /** @type {number | 'words' | null} */
  const kind = await new Promise((resolve) => {
    const pick = (/** @type {number | 'words' | null} */ k) => () => { closeOverlay(); resolve(k); };
    overlay().replaceChildren(h('div', { class: 'sheet' },
      h('h2', null, 'How do you want to unlock?'),
      h('div', { class: 'choices' },
        ...[4, 6, 8].map((n) => h('button', { class: 'choice', onClick: pick(n) }, `${n} digits`)),
        h('button', { class: 'choice', onClick: pick('words') }, 'Words')),
      h('button', { class: 'ghost', onClick: pick(null) }, 'Cancel')));
  });
  if (kind === null) return null;
  if (kind === 'words') {
    const password = await openPassword({ title: 'Choose a password', check: async (p) => (p.length < 4 ? 'Use at least 4 characters.' : /^\d+$/.test(p) ? 'Use some letters, or choose digits instead.' : null) });
    return password && openPassword({ title: 'Type it again', check: async (p) => (p === password ? null : 'Those passwords do not match.') });
  }
  const pin = await openPinPad({ title: `Choose ${kind} digits`, length: kind });
  return pin && openPinPad({ title: 'Enter it again', length: kind, check: async (p) => (p === pin ? null : 'Those PINs do not match.') });
}

/** @param {Date} date @param {string} format */
export function formatTime(date, format) {
  return date.toLocaleTimeString('en-GB', { hour: format === '12h' ? 'numeric' : '2-digit', minute: '2-digit', hour12: format === '12h' });
}

/** @param {Date} date */
export function formatDate(date) {
  return dateText(date, { weekday: 'long', day: 'numeric', month: 'long' });
}

let dateFormat = 'words';
/** How dates are written, from Settings → Display. @param {string} format */
export function setDateFormat(format) { dateFormat = format; }

/** The order dates are typed in. @returns {('day' | 'month' | 'year')[]} */
export function dateOrder() { return dateFormat === 'ymd' ? ['year', 'month', 'day'] : dateFormat === 'mdy' ? ['month', 'day', 'year'] : ['day', 'month', 'year']; }

/** A day in the chosen format: "3 December", or with numbers. The options say which parts are wanted. @param {Date} date @param {Intl.DateTimeFormatOptions} options */
export function dateText(date, options) {
  if (dateFormat === 'words') return date.toLocaleDateString('en-GB', options);
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  const numbers = dateFormat === 'ymd' ? `${year}-${month}-${day}`
    : [...(dateFormat === 'mdy' ? [month, day] : [day, month]), ...(options.year ? [year] : [])].join('/');
  return options.weekday ? `${date.toLocaleDateString('en-GB', { weekday: options.weekday })} ${numbers}` : numbers;
}
