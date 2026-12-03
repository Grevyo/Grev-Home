// @ts-check
// Small UI helpers: element builder, toast, on-screen keyboard and PIN pad (the screen has no keyboard).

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

// Touch feedback: whatever is pressed lights up straight away and stays lit long enough to see, even on a quick
// tap (the browser's own :active state is too brief on a touchscreen).
const PRESS_MIN_MS = 140;
window.addEventListener('pointerdown', (e) => {
  const target = /** @type {HTMLElement | null} */ (e.target instanceof Element ? e.target.closest('button, a, [data-press]') : null);
  if (!target || (target instanceof HTMLButtonElement && target.disabled)) return;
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

export const colours = ['#2FC7FF', '#8B5CF6', '#FF5C7A', '#FF9F1C', '#3EE08F', '#F7D046', '#4C6FFF', '#E055C8'];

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
 * @param {{ title: string, check?: (pin: string) => Promise<string | null>, minLength?: number }} options
 *   check returns an error message to show, or null when the PIN is accepted.
 * @returns {Promise<string | null>}
 */
export function openPinPad(options) {
  return new Promise((resolve) => {
    let pin = '';
    const dots = h('div', { class: 'dots' });
    const error = h('div', { class: 'error' });
    const min = options.minLength || 4;
    const paint = () => dots.replaceChildren(...Array.from({ length: Math.max(min, pin.length) }, (_, i) => h('i', { class: i < pin.length ? 'on' : '' })));
    const submit = async () => {
      if (pin.length < min) { error.textContent = `Enter at least ${min} digits.`; return; }
      if (options.check) {
        const problem = await options.check(pin);
        if (problem) { error.textContent = problem; pin = ''; paint(); return; }
      }
      closeOverlay();
      resolve(pin);
    };
    /** @param {string} d */
    const press = (d) => { if (pin.length < 8) { pin += d; error.textContent = ''; paint(); } };
    const grid = h('div', { class: 'grid' },
      ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => h('button', { onClick: () => press(d) }, d)),
      h('button', { class: 'ghost', onClick: () => { pin = pin.slice(0, -1); paint(); } }, '⌫'),
      h('button', { onClick: () => press('0') }, '0'),
      h('button', { class: 'primary', onClick: submit }, '✓'));
    paint();
    overlay().replaceChildren(h('div', { class: 'pinpad' },
      h('h2', null, options.title), dots, error, grid,
      h('button', { class: 'ghost', onClick: () => { closeOverlay(); resolve(null); } }, 'Cancel')));
  });
}

/** @param {Date} date @param {string} format */
export function formatTime(date, format) {
  return date.toLocaleTimeString('en-GB', { hour: format === '12h' ? 'numeric' : '2-digit', minute: '2-digit', hour12: format === '12h' });
}

/** @param {Date} date */
export function formatDate(date) {
  return date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}
