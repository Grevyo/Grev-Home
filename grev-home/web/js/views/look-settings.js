// @ts-check
// Settings → Display → Appearance, and Settings → Photos (the family's photos in Immich).
import { api } from '../api.js';
import { h, toast, textField } from '../ui.js';
import { adminApproval } from '../admin.js';
import { onServer } from './connections.js';
import { editLockScreen } from '../lock-scene.js';
import { numberField } from '../pickers.js';
import { applyAppearance, sizeOf, DEFAULT_APPEARANCE } from '../appearance.js';
import { state, refreshStatus } from '../main.js';

const ACCENTS = ['#2FC7FF', '#8B5CF6', '#3EE08F', '#FF9F1C', '#FF5C7A', '#F7D046'];
const NIGHTS = [['21:00', '06:30'], ['22:00', '06:30'], ['22:30', '07:00'], ['23:00', '07:30'], ['00:00', '00:00']];

/** The Appearance card. */
export function appearanceCard() {
  const card = h('div', { class: 'card' });
  const look = { ...DEFAULT_APPEARANCE, ...((state.status && state.status.appearance) || {}) };
  const save = async () => {
    applyAppearance(look);
    try { await api.saveAppearance(look); await refreshStatus(); } catch (e) { toast(/** @type {Error} */ (e).message); }
    paint();
  };
  /** @param {string[][]} options @param {() => string} get @param {(v: string) => void} set */
  const choices = (options, get, set) => h('div', { class: 'choices' }, ...options.map(([value, label]) =>
    h('button', { class: get() === value ? 'choice on' : 'choice', onClick: () => { set(value); save(); } }, label)));
  const paint = () => card.replaceChildren(
    h('h2', null, 'Appearance'),
    h('label', null, 'Theme'),
    choices([['dark', '🌙 Dark'], ['light', '☀️ Light'], ['contrast', '◐ High contrast']], () => look.theme, (v) => { look.theme = v; }),
    h('label', null, 'Size of everything'),
    numberField({ title: 'Size of everything', value: sizeOf(look), steps: [-5, 5], min: 70, max: 130, unit: (n) => `${n}%`, onChange: (n) => { look.size = n || 100; save(); } }),
    h('p', { class: 'muted' }, 'Smaller fits more on the screen. 100% is the usual size.'),
    h('label', null, 'Colour'),
    h('div', { class: 'choices swatches' }, ...ACCENTS.map((c) => h('button', { class: look.accent === c ? 'choice on' : 'choice', style: { background: c }, onClick: () => { look.accent = c; save(); } }))),
    h('label', null, 'Movement'),
    choices([['off', 'Animations on'], ['on', 'Reduce movement']], () => (look.reduceMotion ? 'on' : 'off'), (v) => { look.reduceMotion = v === 'on'; }),
    h('label', null, 'Night (the lock screen dims and the screen turns down)'),
    choices(NIGHTS.map(([a, b]) => [`${a}-${b}`, a === b ? 'Never' : `${a} to ${b}`]), () => `${look.nightStart}-${look.nightEnd}`, (v) => { [look.nightStart, look.nightEnd] = v.split('-'); }));
  paint();
  return card;
}

/** Settings → Photos. @param {HTMLElement} card */
export async function photoSettings(card) {
  /** @type {{ connected: boolean, url: string | null, album: string | null, hasKey: boolean }} */
  let saved = { connected: false, url: null, album: null, hasKey: false };
  try { saved = await api.photoSettings(); } catch (e) { toast(/** @type {Error} */ (e).message); }
  let url = saved.url || onServer.photos || '';
  /** @type {string | null} */
  let key = null;
  let album = saved.album;
  /** @type {{ id: string, name: string, count: number }[]} */
  let albums = [];
  const result = h('div', { class: 'small-text' });
  const copies = h('div', { class: 'kept-photos' });
  /** Whether what's chosen is kept on this tablet, and how far it's got. */
  const showKept = async () => {
    const k = await api.keptPhotos().catch(() => null);
    if (!k) return;
    const size = k.bytes >= 1e9 ? `${(k.bytes / 1e9).toFixed(1)} GB` : `${Math.round(k.bytes / 1e6)} MB`;
    copies.replaceChildren(
      h('label', null, 'Keep copies on this tablet'),
      h('div', { class: 'choices' }, ...[true, false].map((on) => h('button', { class: k.on === on ? 'choice on' : 'choice', onClick: async () => {
        try { await api.keepPhotos(on); showKept(); } catch (e) { toast(/** @type {Error} */ (e).message); }
      } }, on ? 'Yes, for smooth videos' : 'No, play from the server'))),
      h('p', { class: 'muted' }, !k.on ? 'Videos play straight from where they’re kept, over the Wi-Fi. Any copies here are deleted.'
        : `${k.of ? `${k.kept} of ${k.of} ready, using ${size}. ` : ''}${k.full ? 'This tablet is nearly full, so the rest play from the server. ' : k.doing ? `${k.doing}… ` : ''}Everything chosen for photo frames and the lock screen is copied once. Anything you remove from the album or folder is deleted here too.`));
  };
  const timer = setInterval(() => { if (card.isConnected) showKept(); else clearInterval(timer); }, 15 * 1000);
  showKept();
  const paint = () => card.replaceChildren(
    h('h2', null, 'Photos'),
    h('p', { class: 'muted' }, 'Show the family\'s photos on tiles and the lock screen from your Immich photo library (an app on ZimaOS and most home servers). In Immich, open Account settings → API keys → New API key, and paste it here. The album here is used where nothing else has been chosen.'),
    h('label', null, 'Immich address'),
    textField({ value: url, placeholder: 'e.g. http://zimaos.local:2283', maxLength: 200, onChange: (v) => { url = v.trim(); } }).el,
    h('div', { class: 'choices' }, ...['http://zimaos.local:2283', 'http://immich.local:2283'].map((ex) => h('button', { class: 'choice', onClick: () => { url = ex; paint(); } }, ex))),
    h('label', null, 'API key'),
    textField({ value: '', password: true, placeholder: saved.hasKey ? 'Key saved (type to change)' : 'Immich API key', maxLength: 200, onChange: (v) => { key = v; } }).el,
    h('label', null, 'Album'),
    h('div', { class: 'choices' },
      h('button', { class: album === null ? 'choice on' : 'choice', onClick: () => { album = null; paint(); } }, '🎲 Random photos'),
      ...albums.map((a) => h('button', { class: album === a.id ? 'choice on' : 'choice', onClick: () => { album = a.id; paint(); } }, `${a.name} (${a.count})`)),
      album && !albums.some((a) => a.id === album) ? h('button', { class: 'choice on' }, 'Chosen album') : null),
    result,
    h('div', { class: 'row' },
      h('button', { onClick: test }, albums.length ? 'Test again' : 'Test and list albums'),
      h('button', { class: 'primary', onClick: save }, 'Save'),
      saved.connected ? h('button', { class: 'danger', onClick: remove }, 'Disconnect') : null), copies);
  async function test() {
    result.textContent = 'Testing…'; result.className = 'small-text muted';
    try {
      const r = await api.testPhotos(url, key);
      albums = r.albums || [];
      result.textContent = r.ok ? `✓ Connected. ${albums.length} album${albums.length === 1 ? '' : 's'} found.` : `✗ ${r.error}`;
      result.className = r.ok ? 'small-text ok-text' : 'small-text error-text';
      paint();
    } catch (e) { result.textContent = `✗ ${/** @type {Error} */ (e).message}`; result.className = 'small-text error-text'; }
  }
  async function save() {
    const approval = await adminApproval();
    if (!approval) return;
    try { saved = await api.savePhotos(url, key, album, approval); key = null; toast('Photos saved. They show on the lock screen.'); paint(); }
    catch (e) { toast(/** @type {Error} */ (e).message); }
  }
  async function remove() {
    const approval = await adminApproval();
    if (!approval) return;
    try { await api.removePhotos(approval); saved = { connected: false, url: null, album: null, hasKey: false }; url = ''; album = null; albums = []; toast('Photos disconnected'); paint(); }
    catch (e) { toast(/** @type {Error} */ (e).message); }
  }
  paint();
}

/** Opens the lock screen's own choices. */
export const lockScreenCard = () => h('div', { class: 'card' }, h('h2', null, 'Lock screen'),
  h('p', { class: 'muted' }, 'Choose its photos or scenery, the clock, and what’s over them.'),
  h('div', { class: 'row' }, h('button', { class: 'primary', onClick: editLockScreen }, '🔒 Change the lock screen')));
