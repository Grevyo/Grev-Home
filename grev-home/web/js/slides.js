// @ts-check
// Photos (and videos) one after another, for the photo tile and the lock screen, and choosing which.
import { api, unlocked } from './api.js';
import { h, toast } from './ui.js';
import { adminApproval } from './admin.js';
import { mediaSrc } from './views/photos.js';

/** @typedef {import('./views/photos.js').MediaItem} MediaItem */

/** Photos from a folder come screen-sized (made once by the agent and kept); Immich's already are. @param {MediaItem} item */
const screenSrc = (item) => mediaSrc(item) + (item.source === 'local' || item.source === 'server' ? '&size=screen' : '');
/** If a screen-sized copy can't be made, the original is shown instead. @param {HTMLElement} img @param {MediaItem} item */
const orOriginal = (img, item) => img.addEventListener('error', (e) => {
  if (!(img instanceof HTMLImageElement) || !img.src.includes('&size=screen')) return;
  e.stopImmediatePropagation();
  img.src = mediaSrc(item);
}, { once: true });

/**
 * Panning moves the photo as a layer, which the graphics chip does cheaply, rather than redrawing it: the photo is
 * sized to cover its pane, and slides by how much it's bigger.
 * @param {HTMLImageElement} img
 */
function panLayer(img) {
  const pane = img.parentElement;
  if (!pane || !img.naturalWidth || !pane.clientWidth) return;
  const width = pane.clientWidth, height = pane.clientHeight;
  const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
  const w = img.naturalWidth * scale, ht = img.naturalHeight * scale;
  img.classList.add('pan-layer');
  Object.assign(img.style, { width: `${w}px`, height: `${ht}px` });
  img.style.setProperty('--pan-x', `${width - w}px`);
  img.style.setProperty('--pan-y', `${height - ht}px`);
}

/** Narrower than this (width over height), a photo is upright: it needs, and can be, a partner. */
const UPRIGHT = 1 / 1.1;

/** How long each one stays up. @type {import('./tile-look.js').Choice} */
export const EVERY_CHOICE = ['every', 'Change photo', [['', 'Every 30 seconds'], ['10', '10 seconds'], ['60', 'Minute'], ['300', '5 minutes'], ['3600', 'Hour']]];
/** @type {import('./tile-look.js').Choice} */
export const ORDER_CHOICE = ['order', 'Order', [['', 'Mixed up'], ['set', 'In order']]];
/** How one gives way to the next. @type {import('./tile-look.js').Choice} */
export const SWAP_CHOICE = ['swap', 'Between photos', [['', 'Fade'], ['drift', 'Fade, with a slow zoom'], ['slide', 'Slide across'], ['cut', 'Straight to the next']]];
/** @type {import('./tile-look.js').Choice} */
export const FIT_CHOICE = ['fit', 'Photo size', [['', 'Fill the space'], ['whole', 'Whole photo']]];
/** @type {import('./tile-look.js').Choice} */
export const VIDEOS_CHOICE = ['videos', 'Videos and live photos', [['', 'Play'], ['live', 'Just live photos'], ['off', 'Just photos']]];
/** @type {import('./tile-look.js').Choice[]} */
export const LOCK_PHOTO_CHOICES = [
  ['layout', 'Photo layout', [['', 'One at a time'], ['collage', 'Two side by side'], ['mix', 'Alternate single and collage']]],
  ['motion', 'Live Photo playback', [['', 'Once per slide'], ['repeat', 'Repeat while shown']]],
  ['still', 'Still before motion', [['', 'Play right away'], ['3', '3 seconds'], ['5', '5 seconds'], ['10', '10 seconds']]],
  ['preload', 'Buffer motion before playing', [['', 'Off'], ['on', 'On']]],
  ['pan', 'Pan across cropped photos', [['', 'Off'], ['up', 'Bottom to top'], ['down', 'Top to bottom'], ['alternate', 'Alternate direction']]],
];
/** @type {import('./tile-look.js').Choice} */
export const PHOTOS_CHOICE = ['photos', 'Photo source', choosePhotos];
const photoKeys = ['photos', 'photos2', 'photos3', 'photos4'];
/** @type {import('./tile-look.js').Choice[]} */
export const PHOTO_SOURCES = [PHOTOS_CHOICE, ...photoKeys.slice(1).map((key, i) =>
  /** @type {import('./tile-look.js').Choice} */ ([key, `Extra photo source ${i + 1}`, choosePhotos]))];

/**
 * Shows the chosen photos, for as long as it's on the page.
 * @param {(showing: boolean) => void} changed whether there's anything to show
 */
export function slides(changed) {
  const el = h('div', { class: 'photo-frame' });
  /** @type {MediaItem[]} */
  let items = [];
  let at = 0;
  let timer = 0;
  let motionTimer = 0;
  /** Held still while someone types their PIN over it: a playing video makes the keys slow. */
  let held = false;
  /** The next photo was due while it was held. */
  let due = false;
  let slide = 0;
  let loading = 0;
  let showingAt = 0;
  let key = '';
  /** @type {Record<string, string>} */
  let look = {};
  /** The video or live photo showing. @type {HTMLVideoElement | null} */
  let moving = null;
  const sound = h('button', { class: 'sound', hidden: true, 'aria-label': 'Sound', onClick: (/** @type {Event} */ e) => {
    e.stopPropagation();
    if (!moving) return;
    moving.muted = !moving.muted;
    sound.textContent = moving.muted ? '🔇' : '🔊';
    if (moving.muted || !moving.classList.contains('live')) return;
    moving.currentTime = 0; // it's only a few seconds: hear all of it
    moving.classList.add('show');
    moving.play().catch(() => {});
  } });
  const hear = (/** @type {HTMLVideoElement | null} */ video) => { moving = video; sound.hidden = !video; sound.textContent = '🔇'; };
  /** @param {MediaItem} item @param {() => boolean} [canPlay] */
  const videoOf = (item, canPlay = () => true) => {
    const video = /** @type {HTMLVideoElement} */ (h('video', { src: mediaSrc(item), muted: true, preload: look.preload ? 'auto' : 'metadata', autoplay: !look.preload && canPlay(), playsinline: true }));
    video.muted = true;
    let retried = false;
    const retry = (/** @type {Event} */ event) => {
      if (!video.hasAttribute('src') || retried || !el.contains(video)) return;
      if (event.type === 'loadeddata' && video.videoWidth > 0) return;
      event.stopImmediatePropagation();
      retried = true;
      video.src = mediaSrc(item) + '&compatible=true';
      if (canPlay()) playBuffered(video);
    };
    video.addEventListener('loadeddata', retry);
    video.addEventListener('error', retry);
    return video;
  };
  /** @param {HTMLVideoElement} video */
  const playBuffered = (video) => {
    if (!look.preload || video.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) {
      video.play().catch(() => {});
      return;
    }
    video.oncanplaythrough = () => {
      video.oncanplaythrough = null;
      if (el.contains(video)) video.play().catch(() => {});
    };
  };
  const discard = (/** @type {Element} */ node) => {
    for (const video of node instanceof HTMLVideoElement ? [node] : node.querySelectorAll('video')) {
      video.oncanplaythrough = null; video.pause(); video.removeAttribute('src'); video.load();
    }
    node.remove();
  };
  const clear = () => { clearTimeout(motionTimer); for (const child of [...el.children]) discard(child); ready.clear(); };
  /** The next photos, made screen-sized by the agent and decoded while this one shows, so each change is smooth. */
  const ready = new Map();
  /** Upright photos skipped in a row (with none to pair with): after going all the way round, one is shown whole. */
  let skipped = 0;
  /** Each photo's width over its height, once it's been loaded. @type {Map<string, number>} */
  const shapes = new Map();
  /** @param {MediaItem} item @returns {Promise<number>} its width over its height, or 0 if it won't load */
  const shapeOf = (item) => {
    const src = screenSrc(item);
    const known = shapes.get(src);
    if (known) return Promise.resolve(known);
    /** @type {HTMLImageElement} */
    const img = ready.get(src) || new Image();
    if (!img.src) { img.decoding = 'async'; img.src = src; }
    return img.decode().then(() => { const shape = img.naturalWidth / img.naturalHeight; shapes.set(src, shape); return shape; }, () => 0);
  };
  /**
   * An upright photo for beside an upright one, from the next few (each is loaded to see its shape, for up to 4 seconds
   * in all), or null.
   * @param {MediaItem} item
   */
  const uprightPartner = async (item) => {
    const after = items.slice(showingAt + 1).concat(items.slice(0, showingAt)).filter((p) => p.kind === 'image' && p.id !== item.id);
    // One already known to be upright first, then the next few are loaded to see.
    const known = after.find((p) => (shapes.get(screenSrc(p)) ?? 1) < UPRIGHT);
    if (known) return known;
    const until = Date.now() + 4000;
    for (const p of after.filter((p) => !shapes.has(screenSrc(p))).slice(0, 6)) {
      const left = until - Date.now();
      if (left <= 0) break;
      const shape = await Promise.race([shapeOf(p), /** @type {Promise<number>} */ (new Promise((done) => setTimeout(() => done(0), left)))]);
      if (shape && shape < UPRIGHT) return p;
    }
    return null;
  };
  const ahead = () => {
    /** @type {string[]} */
    const wanted = [];
    for (let i = 0; i < items.length && wanted.length < 2; i++) {
      const item = items[(at + i) % items.length];
      if (item.kind === 'image' && !wanted.includes(screenSrc(item))) wanted.push(screenSrc(item));
    }
    for (const src of [...ready.keys()]) if (!wanted.includes(src)) ready.delete(src);
    for (const src of wanted) {
      if (ready.has(src)) continue;
      const img = new Image();
      img.fetchPriority = 'low';
      img.decoding = 'async';
      img.src = src;
      img.decode().catch(() => {});
      ready.set(src, img);
    }
  };
  const next = () => {
    clearTimeout(timer);
    timer = 0;
    if (held) { due = true; return; }
    if (!items.length) return;
    hear(null);
    for (const video of el.querySelectorAll('video')) { video.oncanplaythrough = null; video.muted = true; video.pause(); }
    clearTimeout(motionTimer);
    showingAt = at % items.length;
    const item = items[at++ % items.length];
    const turn = ++slide;
    const gone = () => turn !== slide || !key;
    const show = (/** @type {HTMLElement} */ shown) => {
      if (gone()) return;
      hear(shown instanceof HTMLVideoElement ? shown : null);
      if (shown.parentNode !== el) el.append(shown);
      shown.getBoundingClientRect(); // so it starts from hidden
      shown.classList.add('show');
      changed(true);
      ahead();
      const old = [...el.children].slice(0, -1);
      old.forEach((o) => { if (o instanceof HTMLVideoElement) o.muted = true; });
      setTimeout(() => old.forEach(discard), 2000);
    };
    if (item.kind === 'video') {
      const video = videoOf(item);
      el.append(video);
      video.addEventListener('playing', () => {
        if (gone()) return;
        clearTimeout(timer);
        if (!video.videoWidth) { discard(video); timer = window.setTimeout(next, 1000); return; } // only its sound can play here
        show(video);
        if (Number.isFinite(video.duration)) timer = window.setTimeout(next, video.duration * 2000 + 60000); // it got stuck
      }, { once: true });
      for (const end of ['ended', 'error']) video.addEventListener(end, () => {
        if (gone()) return;
        if (video.error) discard(video);
        clearTimeout(timer);
        timer = window.setTimeout(next, 1000);
      }, { once: true });
      timer = window.setTimeout(next, 30000); // it won't start
      playBuffered(video);
      return;
    }
    const duration = Number(look.every || 30);
    const card = h('div', { class: 'photo-slide',
      'data-pan': look.pan === 'alternate' ? (turn % 2 ? 'up' : 'down') : look.pan });
    card.style.setProperty('--photo-duration', duration + 's');
    const primary = h('div', { class: 'photo-pane' });
    card.append(primary);
    const partner = look.layout === 'collage' || (look.layout === 'mix' && turn % 2 === 0)
      ? items.slice(showingAt + 1).concat(items.slice(0, showingAt)).find(p => p.kind === 'image' && p.id !== item.id)
      : null;
    /** @param {MediaItem} beside */
    const besideIt = (beside) => {
      card.classList.add('collage');
      const companion = h('img', { src: screenSrc(beside), alt: '' });
      orOriginal(companion, beside);
      companion.addEventListener('error', () => { companion.parentElement?.remove(); card.classList.remove('collage'); });
      card.append(h('div', { class: 'photo-pane' }, companion));
    };
    if (partner) besideIt(partner);
    const img = /** @type {HTMLImageElement} */ (h('img', { src: screenSrc(item), alt: '' }));
    orOriginal(img, item);
    primary.append(img);
    img.addEventListener('load', async () => {
      if (gone()) return;
      shapes.set(screenSrc(item), img.naturalWidth / img.naturalHeight);
      // An upright photo filling a wide screen loses over half of itself, so it's only ever shown beside another upright
      // one (any photo already beside it is swapped for one that suits; panning still shows what's cropped). With none
      // to go beside, it's skipped, unless it's the only photo there is, which is shown whole.
      // The frame is hidden until its first photo shows, so then it's the space around it that's measured.
      const space = el.clientWidth ? el : el.parentElement;
      if (el.dataset.fit !== 'whole' && img.naturalWidth / img.naturalHeight < UPRIGHT && space && space.clientWidth > space.clientHeight * 1.1) {
        const beside = await uprightPartner(item);
        if (gone()) return;
        card.querySelectorAll('.photo-pane:not(:first-child)').forEach((pane) => pane.remove());
        card.classList.remove('collage');
        if (beside) {
          besideIt(beside);
          if (items[at % items.length] === beside) at++; // so it isn't shown again straight after
        } else if (items.some((p) => p.kind === 'image' && p.id !== item.id) && ++skipped < items.length) {
          discard(card);
          clearTimeout(timer);
          timer = window.setTimeout(next, 0);
          return;
        } else card.classList.add('whole');
      }
      skipped = 0;
      show(card);
      if (card.dataset.pan && el.dataset.fit !== 'whole' && !card.classList.contains('whole')) requestAnimationFrame(() => card.querySelectorAll('img').forEach((i) => { const one = /** @type {HTMLImageElement} */ (i); if (one.complete) panLayer(one); else one.addEventListener('load', () => panLayer(one), { once: true }); }));
      if (!item.live || look.videos === 'off') return;
      let started = false;
      const video = videoOf({ ...item, kind: 'video', id: item.live }, () => started && !gone());
      video.className = 'live';
      const begin = () => {
        if (gone() || !el.contains(video)) return;
        started = true;
        if (video.ended && !video.seekable.length) video.load();
        playBuffered(video);
      };
      const wait = () => { motionTimer = window.setTimeout(begin, Number(look.still || 0) * 1000); };
      video.addEventListener('playing', () => {
        if (gone() || !video.videoWidth) return;
        video.classList.add('show');
        if (moving !== video) hear(video);
      });
      video.addEventListener('ended', () => {
        video.classList.remove('show');
        if (!gone() && look.motion === 'repeat') wait();
      });
      video.addEventListener('error', () => { if (moving === video) hear(null); discard(video); });
      primary.append(video);
      wait();
    }, { once: true });
    img.addEventListener('error', () => {
      if (!gone() && items.length > 1) { clearTimeout(timer); timer = window.setTimeout(next, 3000); }
    }, { once: true });
    if (items.length > 1) timer = window.setTimeout(next, duration * 1000);
  };
  const shuffle = (first = 0) => {
    if (look.order) return;
    for (let end = items.length - 1; end > first; end--) {
      const other = first + Math.floor(Math.random() * (end - first + 1));
      [items[end], items[other]] = [items[other], items[end]];
    }
  };
  /** What can show now: a video whose copy is still being made waits, unless there's nothing else. @param {any[]} all @returns {MediaItem[]} */
  const usable = (all) => {
    const wanted = all.filter((i) => !look.videos || i.kind === 'image');
    const now = wanted.filter((i) => !i.waiting);
    return now.length ? now : wanted;
  };
  const load = async () => {
    const request = ++loading;
    const revision = slide;
    const sources = [...new Set(photoKeys.map(k => look[k]).filter(Boolean))];
    const received = new Map();
    await Promise.all((sources.length ? sources : ['all']).map(async id => {
      const { items: all } = await api.pictures(id).catch(() => ({ items: [] }));
      if (request !== loading || !key) return;
      for (const item of all) received.set(JSON.stringify([item.source, item.id]), item);
      if (sources.length > 1 && !items.length && received.size) {
        items = usable([...received.values()]);
        if (items.length) { shuffle(); at = 0; next(); }
      }
    }));
    if (request !== loading || !key) return;
    const available = usable([...received.values()]);
    if (revision !== slide) {
      const known = new Set(items.map(i => JSON.stringify([i.source, i.id])));
      const added = available.filter(i => !known.has(JSON.stringify([i.source, i.id])));
      if (added.length) {
        const alone = items.length === 1;
        items.push(...added);
        shuffle(showingAt + 1);
        if (alone && items[showingAt]?.kind === 'image' && !timer) timer = window.setTimeout(next, Number(look.every || 30) * 1000);
      }
      return;
    }
    if (items.length === 1 && available.length === 1 && JSON.stringify(items[0]) === JSON.stringify(available[0]) && el.querySelector('.show')) return;
    items = available;
    shuffle();
    at = 0;
    if (!items.length) { hear(null); clear(); changed(false); }
    next();
  };
  /** Takes out what's gone from the album, and puts in what's new, without starting again. */
  const update = async () => {
    const request = ++loading;
    const sources = [...new Set(photoKeys.map((k) => look[k]).filter(Boolean))];
    const all = await Promise.all((sources.length ? sources : ['all']).map((id) => api.pictures(id))).catch(() => null);
    if (!all || all.some((a) => a.error) || request !== loading || !key || at > items.length) return;
    const name = (/** @type {MediaItem} */ i) => JSON.stringify([i.source, i.id]);
    const now = new Map(usable(all.flatMap((a) => a.items)).map((i) => /** @type {[string, MediaItem]} */ ([name(i), i])));
    if (!now.size) { load(); return; }
    const stay = (/** @type {MediaItem[]} */ some) => some.flatMap((i) => now.get(name(i)) || []);
    const known = new Set(items.map(name));
    const added = [...now.values()].filter((i) => !known.has(name(i)));
    const before = stay(items.slice(0, at));
    const alone = items.length === 1;
    items = [...before, ...stay(items.slice(at)), ...added];
    at = before.length;
    showingAt = Math.max(0, at - 1);
    if (added.length) shuffle(at);
    if (alone && items.length > 1 && !timer) timer = window.setTimeout(next, Number(look.every || 30) * 1000);
  };
  // Photos are added and taken away, and a server may have been off.
  const refresh = setInterval(() => { if (!key) return; if (!items.length || at >= items.length) load(); else update(); }, 5 * 60 * 1000);
  return {
    el, sound,
    /** The one showing. @returns {[MediaItem[], number]} */
    now: () => [items, showingAt],
    /** @param {Record<string, string>} chosen */
    play(chosen) {
      // Keep the chosen photos, playback and timing, but skip decorative motion.
      if (chosen.animation === 'off') chosen = { ...chosen, swap: 'cut', pan: '' };
      el.dataset.swap = chosen.swap || '';
      el.dataset.fit = chosen.fit || '';
      const wanted = JSON.stringify([...photoKeys.map(k => chosen[k]), chosen.preload, chosen.every, chosen.order, chosen.videos, chosen.layout, chosen.motion, chosen.still, chosen.pan, chosen.fit]);
      if (wanted === key) return;
      slide++;
      clearTimeout(timer);
      clearTimeout(motionTimer);
      for (const video of el.querySelectorAll('video')) { video.oncanplaythrough = null; video.pause(); }
      hear(null);
      [key, look] = [wanted, chosen];
      items = [];
      load();
    },
    pause() { slide++; clearTimeout(timer); hear(null); key = ''; items = []; clear(); },
    /** Keeps what's showing still (videos paused, panning stopped), or lets it carry on. @param {boolean} on */
    hold(on) {
      if (on === held) return;
      held = on;
      el.classList.toggle('held', on);
      if (on) {
        for (const video of el.querySelectorAll('video')) video.pause();
        return;
      }
      for (const video of el.querySelectorAll('video.show')) /** @type {HTMLVideoElement} */ (video).play().catch(() => {});
      if (due) { due = false; next(); }
    },
    stop() { slide++; clearTimeout(timer); clearInterval(refresh); key = ''; clear(); },
  };
}

/** Choose an album, or one photo. @returns {Promise<string | null>} what was chosen, '' for every photo, null for no change */
export function choosePhotos() {
  return new Promise((resolve) => {
    /** @type {'local' | 'immich' | 'server'} */
    let from = 'local';
    /** The open album or folder. @type {{ name: string, root?: string, album: string | null } | null} */
    let open = null;
    let asked = 0;
    const finish = (/** @type {string | null} */ id) => { layer.remove(); resolve(id); };
    const layer = h('div', { class: 'assistant-layer look-layer', onClick: (/** @type {Event} */ e) => { if (e.target === layer) finish(null); } });
    const tabs = h('div', { class: 'choices' });
    const body = h('div', { class: 'look-options' });
    const actions = h('div', { class: 'row actions' });

    /** @param {string | null} [photo] @param {typeof open} [place] */
    const use = async (photo = null, place = open) => {
      try { finish((await api.choosePictures({ from, root: place?.root || null, album: place ? place.album : null, photo })).id); }
      catch (e) { toast(/** @type {Error} */ (e).message); }
    };
    /** Opens it, or uses everything in it. @param {string | HTMLElement} cover @param {string} about @param {NonNullable<typeof open>} place */
    const card = (cover, about, place) => h('div', { class: 'album-choice' },
      h('button', { class: 'album-card', onClick: () => { open = place; draw(); } },
        typeof cover === 'string' ? h('span', { class: 'album-cover icon' }, cover) : cover, h('div', { class: 'medium' }, place.name), h('div', { class: 'small muted' }, about)),
      h('button', { onClick: () => use(null, place) }, '✓ Use all of it'));
    const picture = (/** @type {string} */ src) => h('img', { class: 'album-cover', src, alt: '', loading: 'lazy' });
    const count = (/** @type {number} */ n) => `${n} ${n === 1 ? 'photo' : 'photos'}`;
    /** @param {{ src: string, id: string }[]} photos */
    const grid = (photos) => h('div', { class: 'photo-grid' }, ...photos.map((p) => h('button', { class: 'photo-cell', onClick: () => use(p.id) }, h('img', { src: p.src, alt: '', loading: 'lazy' }))));

    /** @returns {Promise<{ photos: number, content: (Node | string)[] }>} */
    async function local() {
      /** @type {MediaItem[]} */
      const all = (await api.mediaLibrary()).filter((/** @type {MediaItem} */ i) => i.kind === 'image');
      const inside = all.filter((i) => !open || !open.album || i.id.startsWith(`${open.album}/`));
      if (open) return { photos: inside.length, content: [grid(inside.slice(0, 300).map((i) => ({ src: mediaSrc(i), id: i.id })))] };
      const folders = [...new Set(all.map((i) => i.id.slice(0, i.id.lastIndexOf('/'))))].filter((f) => f.includes('/')).sort();
      if (!all.length) return { photos: 0, content: [h('p', { class: 'muted' }, 'There are no photos on this screen yet. Copy some into Photos in Files, or save them from an Immich album in Photos.')] };
      return { photos: 0, content: [h('div', { class: 'album-grid' },
        card(picture(mediaSrc(all[0])), count(all.length), { name: 'Everything on this screen', album: null }),
        ...folders.map((f) => {
          const mine = all.filter((i) => i.id.startsWith(`${f}/`));
          const name = f.slice(f.lastIndexOf('/') + 1);
          return card(picture(mediaSrc(mine[0])), count(mine.length), { name, album: f });
        }))] };
    }
    /** @returns {Promise<{ photos: number, content: (Node | string)[] }>} */
    async function immich() {
      if (open) {
        const data = await api.photoAlbum(open.album);
        if (data.error) throw new Error(data.error);
        const photos = data.assets.filter((/** @type {any} */ a) => a.type === 'image');
        return { photos: photos.length, content: [grid(photos.slice(0, 300).map((/** @type {any} */ a) => ({ src: api.immichImageSrc(a.id), id: a.id })))] };
      }
      const data = await api.photoAlbums();
      if (!data.connected) return { photos: 0, content: [h('p', { class: 'muted' }, 'Connect Immich in Settings → Photos to use its albums here.')] };
      if (data.error) throw new Error(data.error);
      return { photos: 0, content: [h('div', { class: 'album-grid' },
        card('🎲', 'From all your photos', { name: 'A random mix', album: null }),
        ...data.albums.map((/** @type {any} */ a) => card(a.cover ? picture(api.immichImageSrc(a.cover)) : '🖼️', count(a.count), { name: a.name, album: a.id })))] };
    }
    /** @returns {Promise<{ photos: number, content: (Node | string)[] }>} */
    async function server() {
      if (!(await api.server()).connected) return { photos: 0, content: [h('p', { class: 'muted' }, 'Connect your ZimaOS server in Settings → Connections to use photos on it.')] };
      if (!unlocked()) {
        return { photos: 0, content: [h('p', { class: 'muted' }, 'An admin chooses which of the server’s photos everyone can see.'), h('div', { class: 'row' }, h('button', { class: 'primary', onClick: async () => {
          const approval = await adminApproval();
          if (!approval) return;
          try { await api.unlockRecords(approval); draw(); } catch (e) { toast(/** @type {Error} */ (e).message); }
        } }, '🔓 Unlock'))] };
      }
      if (!open) {
        const roots = (await api.fileRoots()).filter((/** @type {any} */ r) => r.id.startsWith('server:'));
        return { photos: 0, content: [h('div', { class: 'album-grid' }, ...roots.map((/** @type {any} */ r) => card('🗄️', 'On your server', { name: r.name, root: r.id, album: '' })))] };
      }
      const { root = '' } = open;
      const { entries } = await api.listFiles(root, open.album || '');
      const photos = entries.filter((/** @type {any} */ e) => e.kind === 'image');
      return { photos: photos.length, content: [
        h('div', { class: 'album-grid' }, ...entries.filter((/** @type {any} */ e) => e.kind === 'folder').map((/** @type {any} */ e) => card('📁', 'Folder', { name: e.name, root, album: e.path }))),
        grid(photos.slice(0, 300).map((/** @type {any} */ e) => ({ src: api.fileSrc(root, e.path, true), id: e.path })))] };
    }

    async function draw() {
      const turn = ++asked;
      tabs.replaceChildren(...[['local', '🖥️ This screen'], ['immich', '☁️ Immich'], ['server', '🗄️ ZimaOS']].map(([id, name]) =>
        h('button', { class: from === id ? 'choice on' : 'choice', onClick: () => { from = /** @type {any} */ (id); open = null; draw(); } }, name)));
      const buttons = (/** @type {number} */ photos) => actions.replaceChildren(
        h('button', { class: 'ghost', onClick: () => finish(null) }, 'Cancel'),
        open ? h('button', { onClick: () => {
          const { album, root } = /** @type {NonNullable<typeof open>} */ (open);
          if (from !== 'server' || !album) open = null;
          else { const up = album.slice(0, Math.max(0, album.lastIndexOf('/'))); open = { name: up.slice(up.lastIndexOf('/') + 1) || 'Server', root, album: up }; }
          draw();
        } }, '← Back') : '',
        h('span', { class: 'spacer' }),
        open ? h('button', { class: 'primary', onClick: () => use() }, photos ? `Use all ${count(photos)}` : 'Use all of it') : h('button', { onClick: () => finish('') }, 'Use every photo'));
      buttons(0);
      body.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
      try {
        const { photos, content } = await (from === 'local' ? local : from === 'immich' ? immich : server)();
        if (turn !== asked) return;
        body.replaceChildren(open ? h('p', { class: 'muted' }, `${open.name}. ${photos ? 'Tap a photo to show just that one, or use them all.' : 'No photos here yet.'}`) : '', ...content);
        buttons(photos);
      } catch (e) { if (turn === asked) body.replaceChildren(h('p', { class: 'error-text' }, /** @type {Error} */ (e).message)); }
    }
    layer.append(h('div', { class: 'sheet look-sheet' }, h('h2', null, 'Choose photos'), tabs, body, actions));
    document.body.append(layer);
    draw();
  });
}
