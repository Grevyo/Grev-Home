// @ts-check
// Photos: the family's photos and videos. "On this screen" is what's kept in Photos and Videos on the device
// (copied from a USB stick in Files, or saved from Immich); "Immich" browses the family's Immich albums. Any of
// them can play as a slideshow, and the lock screen shows them in standby (Settings → Photos).
import { api, unlocked } from '../api.js';
import { h, toast } from '../ui.js';
import { go, onBack } from '../main.js';
import { adminApproval } from '../admin.js';
import { startMedia, forgetMedia, paintMedia } from '../media-controls.js';
import { swipe } from './files.js';

/** @typedef {{ kind: 'image' | 'video', source: 'local' | 'immich' | 'server', id: string, name: string | null, live?: string | null }} MediaItem live: the video of a live photo */

/** The address of a photo or video. @param {MediaItem} item */
export function mediaSrc(item) {
  if (item.source === 'local') return api.localMediaSrc(item.id);
  if (item.source === 'server') return api.serverMediaSrc(item.id);
  return item.kind === 'video' ? api.immichVideoSrc(item.id) : api.immichImageSrc(item.id);
}

/**
 * Full screen viewer with swipe, next/previous and a slideshow.
 * @param {MediaItem[]} items @param {number} start @param {{ slideshow?: boolean }} [options]
 */
export function openViewer(items, start, options) {
  let index = start;
  let playing = !!(options && options.slideshow);
  let timer = 0;
  const stage = h('div', { class: 'viewer-stage' });
  const caption = h('div', { class: 'viewer-caption' });
  const playButton = h('button', { class: 'viewer-play' });
  const layer = h('div', { class: 'viewer' });
  /** @type {HTMLVideoElement | null} */
  let video = null;
  const session = {
    title: () => items[index].name || 'Family video', paused: () => video?.paused ?? true,
    toggle: () => { if (video?.paused) video.play().catch(() => {}); else video?.pause(); },
    open: () => { layer.hidden = false; }, close: () => close(),
  };
  const minimise = h('button', { class: 'photo-minimise', 'aria-label': 'Keep playing in top bar', onClick: () => { layer.hidden = true; } }, '↙');
  const next = (/** @type {number} */ d) => { index = (index + d + items.length) % items.length; show(); };
  const schedule = () => {
    clearTimeout(timer);
    if (playing && items[index].kind === 'image') timer = setTimeout(() => next(1), 6000);
  };
  const show = () => {
    const item = items[index];
    const el = item.live ? h('video', { src: mediaSrc({ ...item, kind: 'video', id: item.live }), poster: mediaSrc(item), controls: true, autoplay: true, playsinline: true })
      : item.kind === 'image'
      ? h('img', { src: mediaSrc(item), alt: item.name || '' })
      : h('video', { src: mediaSrc(item), controls: true, autoplay: true, playsinline: true });
    if (item.kind === 'video') el.addEventListener('ended', () => { if (playing) next(1); });
    forgetMedia(session);
    video?.pause();
    video = el instanceof HTMLVideoElement ? el : null;
    minimise.hidden = !video;
    layer.classList.toggle('persistent-media', !!video);
    if (video) {
      startMedia(session);
      video.addEventListener('playing', paintMedia);
      video.addEventListener('pause', paintMedia);
    } else layer.hidden = false;
    stage.replaceChildren(el);
    caption.textContent = `${item.name || ''}  ${index + 1} of ${items.length}`;
    playButton.textContent = playing ? '⏸ Pause' : '▶ Slideshow';
    schedule();
  };
  playButton.addEventListener('click', () => { playing = !playing; show(); });
  const close = () => { forgetMedia(session); video?.pause(); clearTimeout(timer); stage.replaceChildren(); layer.remove(); };
  layer.append(stage, caption, playButton, minimise,
    h('button', { class: 'viewer-close', onClick: close }, '✕'),
    items.length > 1 ? h('button', { class: 'viewer-prev', onClick: () => next(-1) }, '‹') : '',
    items.length > 1 ? h('button', { class: 'viewer-next', onClick: () => next(1) }, '›') : '');
  swipe(stage, next);
  show();
  document.body.append(layer);
}

const ON_THIS_DAY = 'on-this-day';

/** "3 years ago", "1 and 5 years ago". @param {{ yearsAgo: number }[]} memories */
export function memoryYears(memories) {
  const years = memories.map((m) => m.yearsAgo);
  if (years.length === 1) return years[0] === 1 ? 'A year ago today' : `${years[0]} years ago today`;
  return `${years.slice(0, -1).join(', ')} and ${years[years.length - 1]} years ago today`;
}

/** Memories as viewer items, captioned with how long ago. @param {any[]} memories @returns {MediaItem[]} */
export function memoryItems(memories) {
  return memories.flatMap((m) => m.assets.map((/** @type {any} */ a) => ({
    kind: a.type, source: /** @type {'immich'} */ ('immich'), id: a.id, name: `${m.yearsAgo === 1 ? 'A year' : `${m.yearsAgo} years`} ago (${m.year})`,
  })));
}

/** @param {HTMLElement} root */
export function renderPhotos(root) {
  /** @type {'local' | 'immich'} */
  let tab = 'local';
  /** @type {{ id: string, name: string, count: number, cover: string | null }[] | null} */
  let albums = null;
  /** @type {{ id: string | null, name: string } | null} the open Immich album */
  let album = null;
  /** @type {MediaItem[]} */
  let items = [];
  let connected = true;
  /** @type {any[]} Immich photos from today's date in past years */
  let memories = [];
  /** @type {Set<string> | null} chosen to save to this screen (select mode) */
  let picking = null;
  let stopped = false;

  const tabs = h('div', { class: 'segmented' });
  const tools = h('div', { class: 'row' });
  const body = h('div', { class: 'photos-body' });
  onBack(() => { const was = album; album = null; picking = null; if (was) paint(); return !!was; });

  async function load() {
    body.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
    try {
      if (tab === 'local') items = await api.mediaLibrary();
      else if (album && album.id === ON_THIS_DAY) items = memoryItems(memories);
      else if (album) {
        const data = await api.photoAlbum(album.id);
        if (data.error) toast(data.error);
        items = data.assets.map((/** @type {any} */ a) => ({ kind: a.type, source: 'immich', id: a.id, name: a.name, live: a.live }));
      } else {
        const [data, day] = await Promise.all([api.photoAlbums(), api.onThisDay().catch(() => ({ memories: [] }))]);
        memories = day.memories || [];
        connected = data.connected;
        albums = data.albums;
        if (data.error && data.connected) toast(data.error);
      }
    } catch (e) { toast(/** @type {Error} */ (e).message); }
    if (!stopped) paint();
  }

  function paint() {
    tabs.replaceChildren(
      h('button', { class: tab === 'local' ? 'active' : '', onClick: () => { tab = 'local'; album = null; picking = null; load(); } }, '🖥️ On this screen'),
      h('button', { class: tab === 'immich' ? 'active' : '', onClick: () => { tab = 'immich'; album = null; picking = null; load(); } }, '☁️ Immich'));
    const showingItems = tab === 'local' || !!album;
    tools.replaceChildren(...[
      album ? h('span', { class: 'medium' }, album.name) : null,
      h('span', { class: 'spacer' }),
      showingItems && items.length && !picking ? h('button', { class: 'primary', onClick: () => openViewer(items, 0, { slideshow: true }) }, '▶ Slideshow') : null,
      album && items.length && !picking ? h('button', { onClick: () => { picking = new Set(); paint(); } }, '📥 Save to this screen…') : null,
      picking ? h('button', { onClick: () => { picking = new Set(items.map((i) => i.id)); paint(); } }, 'Choose all') : null,
      picking ? h('button', { class: 'primary', disabled: picking.size === 0, onClick: saveChosen }, `Save ${picking.size}`) : null,
      picking ? h('button', { class: 'ghost', onClick: () => { picking = null; paint(); } }, 'Cancel') : null,
    ].filter((x) => x !== null));
    if (tab === 'immich' && !album) { paintAlbums(); return; }
    if (!items.length) {
      body.replaceChildren(h('div', { class: 'card' },
        h('h2', null, tab === 'local' ? 'No photos on this screen yet' : 'This album is empty'),
        h('p', { class: 'muted' }, tab === 'local'
          ? 'Plug in a USB stick and copy photos and videos into Photos or Videos in Files (Settings → Files), or save them from an Immich album.'
          : 'Add photos to it in Immich.'),
        tab === 'local' ? h('button', { onClick: () => go('files') }, '🗂️ Open Files') : ''));
      return;
    }
    body.replaceChildren(h('div', { class: 'photo-grid' }, ...items.map((item, i) => {
      const chosen = picking && picking.has(item.id);
      const thumb = item.kind === 'image' || item.source === 'immich'
        ? h('img', { src: item.source === 'immich' ? api.immichImageSrc(item.id) : mediaSrc(item), alt: '', loading: 'lazy' })
        : h('video', { src: `${mediaSrc(item)}#t=1`, muted: true, preload: 'metadata' });
      return h('button', {
        class: chosen ? 'photo-cell chosen' : 'photo-cell',
        onClick: () => {
          if (picking) { if (picking.has(item.id)) picking.delete(item.id); else picking.add(item.id); paint(); }
          else openViewer(items, i);
        },
      }, thumb, item.kind === 'video' ? h('span', { class: 'photo-badge' }, '▶') : '', chosen ? h('span', { class: 'photo-check' }, '✓') : '');
    })));
  }

  function paintAlbums() {
    if (!connected) {
      body.replaceChildren(h('div', { class: 'card' },
        h('h2', null, 'Connect Immich'),
        h('p', { class: 'muted' }, 'Immich keeps the family\'s photos on your own server (on ZimaOS, for example). Connect it in Settings → Photos with its address and an API key, and its albums show here and on the lock screen.'),
        h('button', { class: 'primary', onClick: () => go('settings') }, '⚙️ Open Settings')));
      return;
    }
    const first = memories.length ? memories[0].assets.find((/** @type {any} */ a) => a.type === 'image') : null;
    body.replaceChildren(h('div', { class: 'album-grid' },
      memories.length ? h('button', { class: 'album-card memory', onClick: () => { album = { id: ON_THIS_DAY, name: 'On this day' }; load(); } },
        first ? h('img', { class: 'album-cover', src: api.immichImageSrc(first.id), alt: '', loading: 'lazy' }) : h('span', { class: 'album-cover icon' }, '📅'),
        h('div', { class: 'medium' }, '📅 On this day'), h('div', { class: 'small muted' }, memoryYears(memories))) : '',
      h('button', { class: 'album-card', onClick: () => { album = { id: null, name: 'A random mix' }; load(); } },
        h('span', { class: 'album-cover icon' }, '🎲'), h('div', { class: 'medium' }, 'A random mix'), h('div', { class: 'small muted' }, 'From all your photos')),
      ...(albums || []).map((a) => h('button', { class: 'album-card', onClick: () => { album = { id: a.id, name: a.name }; load(); } },
        a.cover ? h('img', { class: 'album-cover', src: api.immichImageSrc(a.cover), alt: '', loading: 'lazy' }) : h('span', { class: 'album-cover icon' }, '🖼️'),
        h('div', { class: 'medium' }, a.name), h('div', { class: 'small muted' }, `${a.count} ${a.count === 1 ? 'item' : 'items'}`)))));
  }

  async function saveChosen() {
    if (!picking || picking.size === 0) return;
    if (!unlocked()) {
      const approval = await adminApproval();
      if (!approval) return;
      try { await api.unlockRecords(approval); } catch (e) { toast(/** @type {Error} */ (e).message); return; }
    }
    const ids = [...picking];
    picking = null;
    paint();
    toast(`Saving ${ids.length}…`);
    try {
      const r = await api.saveFromImmich(ids, 'Photos');
      toast(r.saved === ids.length ? `Saved ${r.saved} to this screen` : `Saved ${r.saved} of ${ids.length}`);
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'Photos'), h('span', { class: 'spacer' }), tabs),
    tools, body));
  load();
  return () => { stopped = true; };
}
