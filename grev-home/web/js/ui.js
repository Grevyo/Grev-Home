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

// Scrolling never taps. The touchscreen can lose a finger for a moment at the end of a scroll, and what's left of the
// touch would open whatever is under it: so a touch that moved or scrolled taps nothing, nor does one that starts just
// after it, nor the same finger still resting there. (While it scrolls, the browser hardly says where the finger is.)
const touch = { x: 0, y: 0, moved: false, resting: false, taps: true, scrolled: -5000, lifted: -5000 };
const apart = (/** @type {{ clientX: number, clientY: number }} */ p) => Math.hypot(p.clientX - touch.x, p.clientY - touch.y);
const listening = { capture: true, passive: true };
window.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary) return;
  const now = performance.now();
  touch.resting = now - touch.scrolled < 300 || (now - touch.lifted < 500 && now - touch.scrolled < 2500 && apart(e) < 150);
  Object.assign(touch, { x: e.clientX, y: e.clientY, moved: false, taps: e.pointerType === 'mouse' || !touch.resting });
}, listening);
window.addEventListener('pointercancel', (e) => { if (e.isPrimary && e.pointerType === 'touch') { touch.moved = true; touch.taps = false; } }, listening); // it scrolls
window.addEventListener('touchmove', (e) => {
  if (apart(e.touches[0]) > 25) touch.taps = false;
  if (apart(e.touches[0]) > 40) touch.moved = true;
}, listening);
for (const end of /** @type {const} */ (['touchend', 'touchcancel'])) {
  window.addEventListener(end, (e) => {
    const last = e.changedTouches[0];
    if (last && apart(last) > 25) touch.taps = false;
    if (touch.moved || (last && apart(last) > 40)) touch.scrolled = touch.lifted = performance.now();
    else if (touch.resting) touch.lifted = performance.now();
    if (last) Object.assign(touch, { x: last.clientX, y: last.clientY });
  }, listening);
}
window.addEventListener('scroll', () => { if (performance.now() - touch.scrolled < 150) touch.scrolled = performance.now(); }, listening); // still rolling
window.addEventListener('click', (e) => { if (!touch.taps && e.detail) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
// A soft tick for a real tap (the scrolls stopped just above never get here). Minimising makes its own sound.
window.addEventListener('click', (e) => {
  const hit = e.detail && e.target instanceof Element ? e.target.closest('button, a, [data-press]') : null;
  if (hit && !(hit instanceof HTMLButtonElement && hit.disabled)) feel.tap();
}, true);
/** For something that was held: letting go of it doesn't tap what's there. */
export function dontTap() { touch.taps = false; }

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

/** @param {string} message */
export function toast(message) {
  const el = /** @type {HTMLElement} */ (document.getElementById('toast'));
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(Number(el.dataset.timer));
  el.dataset.timer = String(setTimeout(() => el.classList.remove('show'), 3200));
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

/**
 * Show the on-screen keyboard.
 * @param {{ value?: string, password?: boolean, maxLength?: number, onDone: (value: string) => void, onCancel?: () => void, title?: string, multiline?: boolean }} options
 */
export function openKeyboard(options) {
  let value = options.value || '';
  let shift = false;
  let symbolMode = false;
  const preview = h('div', { class: options.multiline ? 'preview field focused multi' : 'preview field focused' });
  const keysHost = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });

  const updatePreview = () => {
    preview.textContent = options.password ? '•'.repeat(value.length) : value;
    if (!value) preview.textContent = options.title || '';
    preview.classList.toggle('placeholder', !value);
  };
  /** @param {string} ch */
  const type = (ch) => {
    if (options.maxLength && value.length >= options.maxLength) return;
    value += shift ? ch.toUpperCase() : ch;
    if (shift) { shift = false; render(); }
    updatePreview();
  };
  const render = () => {
    const layout = symbolMode ? [rows[0], ...symbols] : rows;
    keysHost.replaceChildren(
      ...layout.map((row) => h('div', { class: 'keys' },
        ...row.map((ch) => h('button', { onClick: () => type(ch) }, shift ? ch.toUpperCase() : ch)))),
      h('div', { class: 'keys' },
        h('button', { class: 'wide', onClick: () => { shift = !shift; render(); } }, shift ? '⇧ ON' : '⇧'),
        h('button', { class: 'wide', onClick: () => { symbolMode = !symbolMode; render(); } }, symbolMode ? 'abc' : '#+='),
        h('button', { class: 'space', onClick: () => type(' ') }, 'space'),
        options.multiline ? h('button', { class: 'wide', onClick: () => { if (!options.maxLength || value.length < options.maxLength) { value += '\n'; updatePreview(); } } }, '↵ New line') : '',
        h('button', { class: 'wide', onClick: () => { value = value.slice(0, -1); updatePreview(); } }, '⌫'),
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
