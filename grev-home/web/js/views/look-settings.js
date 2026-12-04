// @ts-check
// Settings → Display → Appearance, and Settings → Photos (the lock screen's photo frame from Immich).
import { api } from '../api.js';
import { h, toast, textField } from '../ui.js';
import { adminApproval } from '../admin.js';
import { onServer } from './connections.js';
import { applyAppearance, DEFAULT_APPEARANCE } from '../appearance.js';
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
    h('label', null, 'Text size'),
    choices([['normal', 'Normal'], ['large', 'Large'], ['xlarge', 'Extra large']], () => look.textSize, (v) => { look.textSize = v; }),
    h('label', null, 'Colour'),
    h('div', { class: 'choices swatches' }, ...ACCENTS.map((c) => h('button', { class: look.accent === c ? 'choice on' : 'choice', style: { background: c }, onClick: () => { look.accent = c; save(); } }))),
    h('label', null, 'Movement'),
    choices([['off', 'Animations on'], ['on', 'Reduce movement']], () => (look.reduceMotion ? 'on' : 'off'), (v) => { look.reduceMotion = v === 'on'; }),
    h('label', null, 'Night (the lock screen dims and the screen turns down)'),
    choices(NIGHTS.map(([a, b]) => [`${a}-${b}`, a === b ? 'Never' : `${a} to ${b}`]), () => `${look.nightStart}-${look.nightEnd}`, (v) => { [look.nightStart, look.nightEnd] = v.split('-'); }),
    h('label', null, 'Photo frame on the lock screen'),
    choices([['on', 'Show photos'], ['off', 'Just the clock']], () => (look.photoFrame ? 'on' : 'off'), (v) => { look.photoFrame = v === 'on'; }));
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
  const paint = () => card.replaceChildren(
    h('h2', null, 'Photos'),
    h('p', { class: 'muted' }, 'Show the family\'s photos on the lock screen from your Immich photo library (an app on ZimaOS and most home servers). In Immich, open Account settings → API keys → New API key, and paste it here. Choose an album to show only those photos, or leave it to show a random mix.'),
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
      saved.connected ? h('button', { class: 'danger', onClick: remove }, 'Disconnect') : null));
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

/**
 * Standby: which photos and videos the lock screen shows, and for how long.
 * @param {HTMLElement} card
 */
export async function standbySettings(card) {
  /** @type {{ local: boolean, immich: boolean, videos: boolean, seconds: number, shuffle: boolean }} */
  let s;
  let counts = { local: 0, immich: 0 };
  try {
    s = await api.mediaSettings();
    const library = await api.mediaLibrary();
    counts.local = library.length;
  } catch (e) { card.replaceChildren(h('p', { class: 'error-text' }, /** @type {Error} */ (e).message)); return; }
  const save = async () => {
    const approval = await adminApproval();
    if (!approval) { paint(); return; }
    try { s = await api.saveMediaSettings(s, approval); toast('Standby saved'); } catch (e) { toast(/** @type {Error} */ (e).message); }
    paint();
  };
  const toggle = (/** @type {'local' | 'immich' | 'videos' | 'shuffle'} */ key, /** @type {string} */ label) =>
    h('button', { class: s[key] ? 'choice on' : 'choice', onClick: () => { s[key] = !s[key]; save(); } }, `${s[key] ? '✓ ' : ''}${label}`);
  const paint = () => card.replaceChildren(
    h('h2', null, 'Standby'),
    h('p', { class: 'muted' }, 'When nobody is using the screen, the lock screen shows photos and videos behind the clock (not at night). Turn it off altogether in Settings → Display.'),
    h('label', null, 'Show'),
    h('div', { class: 'choices' },
      toggle('local', `Photos and videos on this screen (${counts.local})`),
      toggle('immich', 'From Immich'),
      toggle('videos', 'Play videos (muted)'),
      toggle('shuffle', 'Shuffle')),
    h('label', null, 'Each photo stays up for'),
    h('div', { class: 'choices' }, ...[10, 20, 30, 60, 120, 300].map((n) =>
      h('button', { class: s.seconds === n ? 'choice on' : 'choice', onClick: () => { s.seconds = n; save(); } }, n < 60 ? `${n} seconds` : n === 60 ? '1 minute' : `${n / 60} minutes`))),
    h('p', { class: 'muted small-text' }, 'To add photos and videos to this screen, copy them from a USB stick into Photos or Videos in Files, or save them from an Immich album in the Photos app.'));
  paint();
}
