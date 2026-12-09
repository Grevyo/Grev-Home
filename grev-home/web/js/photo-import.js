// @ts-check
// Reading something from a photo taken on a phone: the screen shows a code to scan, the phone (on the home Wi-Fi) sends
// the photo, and what was read comes back here to check. Events from a letter, shopping from a receipt, or a barcode.
import { api } from './api.js';
import { h, toast, closeOverlay } from './ui.js';
import { qrCanvas } from './qr.js';
import { barcodeCamera, hasCamera } from './barcode-camera.js';

/**
 * @typedef {{ title: string, date: string, start: string | null, end: string | null, location: string | null, notes: string | null }} FoundEvent
 * @typedef {{ name: string, quantity: number, packSize: number | null, unit: string | null, barcode: string | null }} FoundItem
 * @typedef {{ state: string, kind: string, events: FoundEvent[], items: FoundItem[] | null, error: string | null }} ImportState
 */

/**
 * @param {{ kind: 'events' | 'receipt' | 'barcode', title: string, intro: string,
 *   ready: (found: ImportState, show: (...parts: (HTMLElement | string | null)[]) => void, close: () => void, again: () => void) => void }} how
 */
export async function photoImport(how) {
  // A barcode can also be held up to a camera on the tablet, when there is one.
  const camera = how.kind === 'barcode' && await hasCamera();
  /** @type {{ code: string, url: string } | null} */
  let started = null;
  try { started = await api.startPhotoImport(how.kind); } catch (e) { if (!camera) { toast(/** @type {Error} */ (e).message); return; } }
  const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
  const sheet = h('div', { class: 'sheet photo-import' });
  let timer = 0;
  /** @type {{ el: HTMLElement, stop: () => void } | null} */
  let live = null;
  let found = false;
  const close = () => { clearTimeout(timer); live?.stop(); closeOverlay(); };
  const again = () => { close(); photoImport(how); };
  /** @param {(HTMLElement | string | null)[]} parts */
  const show = (...parts) => sheet.replaceChildren(h('h2', null, how.title), ...parts.filter((p) => p !== null));
  const footer = (/** @type {HTMLElement[]} */ ...more) => h('div', { class: 'row' }, h('span', { class: 'spacer' }), ...more);
  if (camera) {
    live = barcodeCamera((item) => { if (found) return; found = true; clearTimeout(timer); how.ready({ state: 'ready', kind: how.kind, events: [], items: [item], error: null }, show, close, again); });
    show(live.el,
      started ? h('div', { class: 'photo-code-small' }, qrCanvas(started.url, 120), h('p', { class: 'muted small' }, 'Or scan this with a phone on the home Wi-Fi and take a photo of the barcode.')) : null,
      footer(h('button', { onClick: close }, 'Cancel')));
  } else if (started) {
    show(h('p', { class: 'muted' }, how.intro),
      h('div', { class: 'photo-code' }, qrCanvas(started.url, 240)),
      h('p', { class: 'muted small' }, 'Scan it with a phone on the home Wi-Fi. The code works once, for 15 minutes, and the photo isn’t kept.'),
      footer(h('button', { onClick: close }, 'Cancel')));
  }
  overlay.replaceChildren(sheet);
  if (!started) return;
  const code = started.code;
  const check = async () => {
    timer = 0;
    if (!sheet.isConnected) return;
    /** @type {ImportState} */
    let now;
    try { now = await api.photoImport(code); } catch (e) {
      if (live) return; // the camera carries on
      show(h('p', null, /** @type {Error} */ (e).message), footer(h('button', { onClick: close }, 'Close')));
      return;
    }
    if (found) return;
    // A photo from the phone wins over the camera.
    if (now.state !== 'waiting') live?.stop();
    if (now.state === 'ready') { found = true; how.ready(now, show, close, again); return; }
    if (now.state === 'failed') {
      show(h('p', null, now.error || 'Couldn’t read that photo.'), footer(h('button', { onClick: close }, 'Close'), h('button', { class: 'primary', onClick: again }, 'Try again')));
      return;
    }
    if (now.state === 'reading') show(h('p', { class: 'photo-reading' }, '📖 Reading the photo… this can take a minute.'), footer(h('button', { onClick: close }, 'Cancel')));
    timer = window.setTimeout(check, 2000);
  };
  timer = window.setTimeout(check, 2000);
}

/**
 * A list to tick through before adding: every row starts ticked.
 * @template T
 * @param {T[]} found @param {(item: T) => (HTMLElement | string)[]} row @param {(n: number) => string} label
 * @param {(picked: T[]) => Promise<void>} add
 * @returns {{ list: HTMLElement, button: HTMLElement }}
 */
export function tickList(found, row, label, add) {
  const picked = new Set(found.map((_, i) => i));
  const list = h('div', { class: 'calendar-list' });
  const button = h('button', { class: 'primary' });
  const paint = () => {
    list.replaceChildren(...found.map((e, i) => h('button', { class: picked.has(i) ? 'list-item choice on' : 'list-item choice', 'aria-pressed': String(picked.has(i)),
      onClick: () => { if (!picked.delete(i)) picked.add(i); paint(); } },
      h('span', null, picked.has(i) ? '✅' : '⬜'), h('span', { class: 'spacer-text' }, ...row(e)))));
    button.textContent = picked.size ? label(picked.size) : 'Pick some to add';
    button.toggleAttribute('disabled', !picked.size);
  };
  button.addEventListener('click', async () => {
    button.setAttribute('disabled', '');
    await add(found.filter((_, i) => picked.has(i)));
  });
  paint();
  return { list, button };
}
