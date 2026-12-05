// @ts-check
// Free live TV: free-to-air channels, and those of the free streaming services.
import { api } from '../api.js';
import { h, toast, openKeyboard } from '../ui.js';
import { onBack } from '../main.js';
import { startMedia, forgetMedia, paintMedia } from '../media-controls.js';
import { filterButton, countryName } from '../filters.js';

/** @typedef {{ id: string, name: string, logo: string | null, country: string | null, kinds: string[], urls: string[] }} Channel */

const PAGE = 120;
/** What's being looked for, kept for next time. */
const wanted = { q: '', country: 'GB', kind: '' };

/** The most common first. @param {(string | null)[]} all @returns {string[]} */
function common(all) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const x of all) if (x) counts.set(x, (counts.get(x) || 0) + 1);
  return [...counts.keys()].sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0));
}

/** @param {HTMLElement} root */
export function renderTv(root) {
  /** @type {Channel[]} */
  let channels = [];
  /** @type {string[]} */
  let favourites = [];
  let message = 'Finding channels…';
  let shown = PAGE;
  const filters = h('div', { class: 'choices filters' });
  const body = h('div', { class: 'organiser-body radio-body' });
  /** @type {(() => void) | null} */
  let close = null;

  const matching = () => {
    const words = wanted.q.toLowerCase().split(/\s+/).filter(Boolean);
    return channels.filter((c) => words.every((w) => c.name.toLowerCase().includes(w)) && (!wanted.country || c.country === wanted.country) && (!wanted.kind || c.kinds.includes(wanted.kind)));
  };
  /** @param {Partial<typeof wanted>} change */
  const look = (change) => { Object.assign(wanted, change); shown = PAGE; paint(); body.scrollTop = 0; };

  /** @param {Channel} c */
  const toggle = async (c) => {
    try { favourites = await api.saveTvFavourites(favourites.includes(c.id) ? favourites.filter((id) => id !== c.id) : [...favourites, c.id]); }
    catch (e) { toast(/** @type {Error} */ (e).message); }
    paint();
  };

  /** @param {Channel} c @param {Channel[]} list */
  const card = (c, list) => h('div', { class: 'station' },
    h('button', { class: 'station-main', onClick: () => watch(c, list) },
      c.logo ? h('img', { src: c.logo, alt: '', loading: 'lazy', class: 'station-logo', onError: (/** @type {Event} */ e) => { /** @type {HTMLImageElement} */ (e.target).replaceWith(h('span', { class: 'station-logo' }, '📺')); } }) : h('span', { class: 'station-logo' }, '📺'),
      h('div', null, h('div', { class: 'medium' }, c.name), h('div', { class: 'small' }, [c.country && c.country !== wanted.country ? countryName(c.country) : '', c.kinds.join(', ')].filter(Boolean).join(' · ')))),
    h('button', { class: 'ghost star', 'aria-label': favourites.includes(c.id) ? `${c.name} is a favourite` : `Make ${c.name} a favourite`, onClick: () => toggle(c) }, favourites.includes(c.id) ? '⭐' : '☆'));

  function paint() {
    const any = wanted.q || wanted.country || wanted.kind;
    filters.replaceChildren(
      h('button', { class: wanted.q ? 'choice on' : 'choice', onClick: () => openKeyboard({ title: 'Channel name, e.g. BBC', value: wanted.q, maxLength: 60, onDone: (v) => look({ q: v.trim(), ...(v.trim() ? { country: '', kind: '' } : {}) }) }) }, '🔍 ', wanted.q || 'Search'),
      filterButton('🌍', 'Any country', wanted.country, common(channels.map((c) => c.country)).map((c) => [c, countryName(c)]), (country) => look({ country })),
      filterButton('🎬', 'Any kind', wanted.kind, common(channels.flatMap((c) => c.kinds)).map((k) => [k, k]), (kind) => look({ kind })),
      any ? h('button', { class: 'ghost', onClick: () => look({ q: '', country: '', kind: '' }) }, '✕ Clear') : '');
    const mine = favourites.map((id) => channels.find((c) => c.id === id)).filter(/** @returns {c is Channel} */ (c) => !!c);
    const found = matching();
    body.replaceChildren(...[
      mine.length ? h('h3', { class: 'device-group' }, '⭐ Favourites') : '',
      mine.length ? h('div', { class: 'station-grid' }, ...mine.map((c) => card(c, mine))) : '',
      channels.length ? h('h3', { class: 'device-group' }, `${found.length} ${found.length === 1 ? 'channel' : 'channels'}`) : '',
      h('div', { class: 'station-grid' }, ...found.slice(0, shown).map((c) => card(c, found))),
      message || !found.length ? h('p', { class: 'muted' }, message || 'No channels found. Try fewer filters.') : '',
      found.length > shown ? h('button', { class: 'more', onClick: () => { shown += PAGE; paint(); } }, 'More channels') : '',
    ].filter(Boolean));
  }

  /** Plays a channel full screen, with the ones either side of it a tap away. @param {Channel} channel @param {Channel[]} list */
  function watch(channel, list) {
    close?.();
    let at = list.indexOf(channel);
    let attempt = 0, waiting = 0, resting = 0;
    /** @type {string[]} */
    let sources = [];
    const video = /** @type {HTMLVideoElement} */ (h('video', { playsinline: true }));
    const note = h('div', { class: 'tv-note' });
    const caption = h('div', { class: 'viewer-caption' });
    const star = h('button', { class: 'viewer-play', 'aria-label': 'Favourite', onClick: async () => { await toggle(list[at]); label(); } });
    const layer = h('div', { class: 'viewer tv persistent-media' });
    const session = {
      title: () => list[at].name, paused: () => video.paused,
      open: () => { layer.hidden = false; wake(); },
      toggle: () => { if (video.paused) video.play().catch(() => {}); else video.pause(); },
      close: () => close?.(),
    };
    const label = () => {
      paintMedia();
      caption.textContent = list[at].name;
      star.textContent = favourites.includes(list[at].id) ? '⭐' : '☆';
    };
    // The buttons go away while it plays, and a tap brings them back.
    const wake = () => {
      layer.classList.remove('resting');
      clearTimeout(resting);
      resting = window.setTimeout(() => layer.classList.toggle('resting', !note.textContent), 5000);
    };
    // Each address is tried through the agent, then straight from the channel.
    const tune = () => {
      clearTimeout(waiting);
      const now = `${at} ${attempt}`;
      if (attempt >= sources.length) {
        video.onerror = null;
        video.removeAttribute('src');
        video.load();
        note.textContent = `${list[at].name} isn’t on right now. Try another channel.`;
        wake();
        return;
      }
      const next = () => { if (now === `${at} ${attempt}`) { attempt++; tune(); } };
      video.onerror = next;
      waiting = window.setTimeout(next, 15000);
      video.src = sources[attempt];
      video.play().catch(() => {});
    };
    video.addEventListener('playing', () => { clearTimeout(waiting); note.textContent = ''; });
    const show = () => {
      sources = list[at].urls.flatMap((u) => [api.streamSrc(u), u]);
      attempt = 0;
      note.textContent = 'Tuning in…';
      label();
      wake();
      tune();
    };
    /** @param {number} by */
    const step = (by) => { at = (at + by + list.length) % list.length; show(); };
    close = () => {
      forgetMedia(session);
      close = null;
      clearTimeout(waiting);
      clearTimeout(resting);
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      layer.remove();
    };
    video.addEventListener('pause', paintMedia);
    video.addEventListener('playing', paintMedia);
    layer.addEventListener('pointerdown', wake);
    layer.append(h('div', { class: 'viewer-stage' }, video), note, caption, star,
      h('button', { class: 'tv-minimise', 'aria-label': 'Keep playing in top bar', onClick: () => { layer.hidden = true; } }, '↙'),
      h('button', { class: 'viewer-close', 'aria-label': 'Close', onClick: () => { if (close) close(); } }, '✕'),
      ...(list.length > 1 ? [h('button', { class: 'viewer-prev', 'aria-label': 'Channel before', onClick: () => step(-1) }, '‹'),
        h('button', { class: 'viewer-next', 'aria-label': 'Next channel', onClick: () => step(1) }, '›')] : []));
    startMedia(session);
    document.body.append(layer);
    show();
  }

  onBack(() => { const was = !!close; if (close) close(); return was; });
  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, h('span', { class: 'title' }, '📺 TV')), filters, body));
  paint();
  api.tv().then((tv) => { ({ channels, favourites } = tv); message = tv.error || ''; }, (e) => { message = e.message; }).then(paint);
  return () => { const layer = document.querySelector('.viewer.tv'); if (layer instanceof HTMLElement) layer.hidden = true; };
}
