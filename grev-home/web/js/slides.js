// @ts-check
// Photos (and videos) one after another, for the photo tile and the lock screen, and choosing which.
import { api, unlocked } from './api.js';
import { h, toast } from './ui.js';
import { adminApproval } from './admin.js';
import { mediaSrc } from './views/photos.js';

/** @typedef {import('./views/photos.js').MediaItem} MediaItem */

/** How long each one stays up. @type {import('./tile-look.js').Choice} */
export const EVERY_CHOICE = ['every', 'Change photo', [['', 'Every 30 seconds'], ['10', '10 seconds'], ['60', 'Minute'], ['300', '5 minutes'], ['3600', 'Hour']]];
/** @type {import('./tile-look.js').Choice} */
export const ORDER_CHOICE = ['order', 'Order', [['', 'Mixed up'], ['set', 'In order']]];
/** How one gives way to the next. @type {import('./tile-look.js').Choice} */
export const SWAP_CHOICE = ['swap', 'Between photos', [['', 'Fade'], ['drift', 'Fade, with a slow zoom'], ['slide', 'Slide across'], ['cut', 'Straight to the next']]];
/** @type {import('./tile-look.js').Choice} */
export const FIT_CHOICE = ['fit', 'Photo size', [['', 'Fill the space'], ['whole', 'Whole photo']]];
/** @type {import('./tile-look.js').Choice} */
export const PHOTOS_CHOICE = ['photos', 'Photos', choosePhotos];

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
  let key = '';
  /** @type {Record<string, string>} */
  let look = {};
  let videos = false;
  const next = () => {
    clearTimeout(timer);
    if (!items.length) return;
    const item = items[at++ % items.length];
    const last = key;
    const show = (/** @type {HTMLElement} */ shown) => {
      if (last !== key) return;
      el.append(shown);
      shown.getBoundingClientRect(); // so it starts from hidden
      shown.classList.add('show');
      changed(true);
      const old = [...el.children].slice(0, -1);
      setTimeout(() => old.forEach((o) => o.remove()), 2000);
    };
    if (item.kind === 'video') {
      const video = /** @type {HTMLVideoElement} */ (h('video', { src: mediaSrc(item), muted: true, autoplay: true, playsinline: true }));
      video.muted = true;
      video.addEventListener('playing', () => show(video), { once: true });
      for (const end of ['ended', 'error']) video.addEventListener(end, () => { if (last === key) timer = window.setTimeout(next, 1000); }, { once: true });
      timer = window.setTimeout(next, 3 * 60 * 1000); // a very long video: move on after three minutes
      return;
    }
    const img = /** @type {HTMLImageElement} */ (h('img', { src: mediaSrc(item), alt: '' }));
    img.addEventListener('load', () => show(img), { once: true });
    img.addEventListener('error', () => { if (last === key && items.length > 1) { clearTimeout(timer); timer = window.setTimeout(next, 3000); } }, { once: true });
    if (items.length > 1) timer = window.setTimeout(next, Number(look.every || 30) * 1000);
  };
  const load = async () => {
    const asked = key;
    const { items: all } = await api.pictures(look.photos || 'all').catch(() => ({ items: [] }));
    if (asked !== key) return;
    items = all.filter((/** @type {MediaItem} */ i) => videos || i.kind === 'image');
    if (!look.order) items.sort(() => Math.random() - 0.5);
    at = 0;
    if (!items.length) { el.replaceChildren(); changed(false); }
    next();
  };
  // Photos are added, and a server may have been off.
  const refresh = setInterval(() => { if (key && (!items.length || at >= items.length)) load(); }, 5 * 60 * 1000);
  return {
    el,
    /** The one showing. @returns {[MediaItem[], number]} */
    now: () => [items, Math.max(0, at - 1) % (items.length || 1)],
    /** @param {Record<string, string>} chosen @param {boolean} withVideos */
    play(chosen, withVideos) {
      el.dataset.swap = chosen.swap || '';
      el.dataset.fit = chosen.fit || '';
      const wanted = JSON.stringify([chosen.photos, chosen.every, chosen.order, withVideos]);
      if (wanted === key) return;
      [key, look, videos] = [wanted, chosen, withVideos];
      load();
    },
    pause() { clearTimeout(timer); key = ''; items = []; el.replaceChildren(); },
    stop() { clearTimeout(timer); clearInterval(refresh); key = ''; el.replaceChildren(); },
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
