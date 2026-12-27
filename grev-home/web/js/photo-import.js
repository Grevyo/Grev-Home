// @ts-check
// Reading something from a photo: taken with the tablet's own camera, or on a phone (on the home Wi-Fi) that scanned a
// code on the screen. What was read comes back here to check: events from a letter, shopping from a receipt, a school
// menu, or a barcode, which can also be typed in.
import { api } from './api.js';
import { h, toast, closeOverlay, openKeyboard } from './ui.js';
import { qrCanvas } from './qr.js';
import { tabletCamera, hasCamera } from './camera.js';

/**
 * @typedef {{ title: string, date: string, start: string | null, end: string | null, location: string | null, notes: string | null }} FoundEvent
 * @typedef {{ name: string, quantity: number, packSize: number | null, unit: string | null, barcode: string | null, pack?: string | null }} FoundItem
 * @typedef {{ state: string, kind: string, events: FoundEvent[], items: FoundItem[] | null, menu: { date: string, food: string }[] | null, error: string | null }} ImportState
 */

const PHOTO_OF = { events: 'letter', receipt: 'receipt', barcode: 'barcode', menu: 'menu' };

/**
 * @param {{ kind: 'events' | 'receipt' | 'barcode' | 'menu', title: string, intro: string,
 *   ready: (found: ImportState, show: (...parts: (HTMLElement | string | null)[]) => void, close: () => void, again: () => void) => void }} how
 */
export async function photoImport(how) {
  const camera = await hasCamera();
  const barcode = how.kind === 'barcode';
  const thing = PHOTO_OF[how.kind];
  /** @type {{ code: string, url: string | null } | null} */
  let started = null;
  try { started = await api.startPhotoImport(how.kind); } catch (e) { if (!barcode) { toast(/** @type {Error} */ (e).message); return; } }
  const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
  const sheet = h('div', { class: 'sheet photo-import' });
  let timer = 0;
  /** @type {ReturnType<typeof tabletCamera> | null} */
  let live = null;
  let found = false;
  const close = () => { clearTimeout(timer); live?.stop(); closeOverlay(); };
  const again = () => { close(); photoImport(how); };
  /** @param {(HTMLElement | string | null)[]} parts */
  const show = (...parts) => sheet.replaceChildren(h('h2', null, how.title), ...parts.filter((p) => p !== null));
  const footer = (/** @type {(HTMLElement | null)[]} */ ...more) => h('div', { class: 'row' }, h('span', { class: 'spacer' }), ...more);
  /** @param {FoundItem} item */
  const gotItem = (item) => {
    if (found) return;
    found = true;
    clearTimeout(timer);
    live?.stop();
    how.ready({ state: 'ready', kind: how.kind, events: [], items: [item], menu: null, error: null }, show, close, again);
  };
  const type = barcode ? h('button', { onClick: () => openKeyboard({ title: 'The number under the barcode', maxLength: 14, onDone: async (text) => {
    const number = text.replace(/\D/g, '');
    if (number.length < 8) { toast('That’s too short. It’s usually 13 numbers.'); return; }
    try { gotItem(await api.lookUpBarcode(number)); } catch (e) { toast(/** @type {Error} */ (e).message); }
  } }) }, '⌨️ Type the number') : null;
  const code = started ? started.code : '';
  const take = h('button', { class: 'primary big-snap', disabled: true, onClick: async () => {
    const photo = live ? await live.snap() : null;
    if (!photo) { toast('The camera isn’t ready yet.'); return; }
    live?.stop();
    show(h('p', { class: 'photo-reading' }, '📖 Reading the photo… this can take a minute.'), footer(h('button', { onClick: close }, 'Cancel')));
    try { await api.sendPhoto(code, photo); } catch (e) {
      show(h('p', null, /** @type {Error} */ (e).message), footer(h('button', { onClick: close }, 'Close'), h('button', { class: 'primary', onClick: again }, 'Try again')));
    }
  } }, '📷 Take photo');
  const byPhone = () => {
    live?.stop();
    live = null;
    if (!started || !started.url) return;
    show(h('p', { class: 'muted' }, how.intro),
      h('div', { class: 'photo-code' }, qrCanvas(started.url, 240)),
      h('p', { class: 'muted small' }, 'Scan it with a phone on the home Wi-Fi. The code works once, for 15 minutes, and the photo isn’t kept.'),
      footer(type, h('button', { onClick: close }, 'Cancel')));
  };
  if (camera) {
    live = tabletCamera(barcode ? { hint: 'Hold the barcode up to the camera, inside the box.', width: 2560, found: gotItem }
      : { hint: `Hold the ${thing} flat in the light, so it fills the picture.`, width: 2592, ready: () => take.removeAttribute('disabled') });
    show(live.el, h('div', { class: 'row' },
      started && started.url ? h('button', { class: 'ghost', onClick: byPhone }, '📱 Use a phone') : null,
      h('span', { class: 'spacer' }), type, h('button', { onClick: close }, 'Cancel'), barcode ? null : take));
  } else if (started && started.url) {
    byPhone();
    sheet.insertBefore(h('p', { class: 'small' }, '📷 Grev Home can’t see a camera on this tablet yet, so ', barcode ? 'type the number under the barcode, or use a phone.' : 'this needs a phone.'), sheet.children[1]);
  } else {
    show(h('p', null, barcode ? 'Grev Home can’t see a camera on this tablet. Type the number under the barcode instead.'
      : 'Grev Home can’t see a camera on this tablet, and it isn’t on the home Wi-Fi for a phone to reach.'), footer(type, h('button', { onClick: close }, 'Close')));
  }
  overlay.replaceChildren(sheet);
  if (!started) return;
  const check = async () => {
    timer = 0;
    if (!sheet.isConnected) { live?.stop(); return; }
    /** @type {ImportState} */
    let now;
    try { now = await api.photoImport(code); } catch (e) {
      if (live) return; // the camera carries on
      show(h('p', null, /** @type {Error} */ (e).message), footer(h('button', { onClick: close }, 'Close')));
      return;
    }
    if (found || !sheet.isConnected) return;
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
