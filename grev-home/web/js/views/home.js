// @ts-check
// The home page (a few tiles worth a glance) and the category pages that hold everything else.
// "Edit" lets each family member (or the family as a whole) choose which tiles are on each page, and their order.
import { api } from '../api.js';
import { h, dontTap, toast } from '../ui.js';
import { state, go } from '../main.js';
import { CATEGORIES, editSidePanel } from '../side-panel.js';
import { barActions } from '../status-bar.js';
import { FEATURES, arrange } from '../features.js';
import { clockTile, weatherTile, launchTile, agendaTile, choresTile, dinnerTile, notesTile, weekTile } from '../tiles.js';
import { openRecords } from './family.js';
import { organiserScreen } from './organiser.js';
import { appIcon, homeApps, openApp, defaultBrowser } from '../apps.js';
import { chooseLook, dress } from '../tile-look.js';

/**
 * @typedef {{ el: HTMLElement, stop?: () => void, choices?: import('../tile-look.js').Choice[], restyle?: (look: Record<string, string>) => void }} Tile
 *   choices: its own, kept with its look and passed to restyle
 */

/** What the home page shows until someone changes it. */
const STANDARD = ['clock', 'weather', 'agenda', 'chores', 'dinner'];
/** Columns and rows, for tiles that haven't been resized. The screen is 8 across. @type {Record<string, string>} */
const HOME_SIZES = { agenda: '4x4', chores: '4x2', dinner: '4x2' };
/** What tiles that only open something can show. @type {import('../tile-look.js').Choice[]} */
const OPENER_SHOWN = [['show', 'Show', [['', 'Everything'], ['name', 'Icon and name'], ['icon', 'Just the icon']]]];
const COLUMNS = 8;
const ROWS = 8;

/** A tile for a GrevStore app. @param {import('../apps.js').StoreApp} app */
function appTile(app) {
  const installing = app.state === 'installing';
  return h('button', { class: installing ? 'tile launch app-tile soon' : 'tile launch app-tile', onClick: () => (installing ? go('store') : openApp(app)) },
    appIcon(app), h('div', { class: 'medium' }, app.name), h('div', { class: 'small' }, installing ? 'Installing…' : app.summary));
}

/**
 * The Internet tile: opens the default browser. Firefox from the first boot; GrevStore can swap it for another.
 * @returns {{ el: HTMLElement, set: (app: import('../apps.js').StoreApp | null) => void }}
 */
function browserTile() {
  /** @type {import('../apps.js').StoreApp | null} */
  let browser = null;
  const icon = h('span', { class: 'icon' });
  const sub = h('div', { class: 'small' }, 'Firefox');
  const el = h('button', { class: 'tile launch', onClick: () => (browser ? openApp(browser) : go('store')) },
    icon, h('div', { class: 'medium' }, 'Internet'), sub);
  return { el, set: (app) => { browser = app; if (app) { icon.replaceChildren(appIcon(app)); sub.textContent = app.name; } } };
}

/** Passes on a tile's own choices. @param {Tile} tile @param {Record<string, string>} look */
function tell(tile, look) {
  if (tile.restyle) tile.restyle(look);
  else tile.el.dataset.show = look.show || '';
}

/** How the clock looked when its style was kept apart from the page's. @param {string} owner @returns {Record<string, string>} */
function oldClock(owner) {
  /** @type {Record<string, string>} */
  const usual = { face: 'digital', font: 'thin', align: 'left', seconds: 'off', date: 'long', part: 'on', sun: 'on', back: 'sky' };
  try {
    const old = Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(`clock-${owner}`) || '{}')).filter(([what, v]) => v && v !== usual[what]));
    if (old.back === 'plain') { delete old.back; old.sky = 'off'; }
    return old;
  } catch { return {}; }
}

/** Leaves things out of tiles there isn't room for them in. */
const room = new ResizeObserver((all) => all.forEach(({ target, borderBoxSize: [{ inlineSize: width, blockSize: height }] }) => {
  target.classList.toggle('short', height < 170);
  target.classList.toggle('tall', height > 320);
  target.classList.toggle('slim', width < 420);
  target.classList.toggle('tiny', width < 220);
}));

/**
 * Every tile there is, made when it is first shown. GrevStore apps join once their list has loaded.
 * @param {() => void} appsLoaded
 */
function tileSet(appsLoaded) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const internet = browserTile();
  /** @type {Record<string, () => Tile>} */
  const makers = {
    ...Object.fromEntries(Object.entries(FEATURES).map(([id, f]) => [id, () => launchTile(f.icon, f.name, f.about, f.open)])),
    clock: () => clockTile(status.timeFormat),
    weather: () => weatherTile(() => go('weather')),
    agenda: () => agendaTile(status.members, status.timeFormat, () => go('calendar')),
    chores: () => choresTile(status.members, () => organiserScreen('chores')),
    dinner: () => dinnerTile(() => organiserScreen('meals')),
    notes: () => notesTile(() => openRecords('note')),
    week: () => weekTile(() => openRecords('countdown')),
    browser: () => internet,
  };
  /** @type {Map<string, Tile>} */
  const made = new Map();
  const set = {
    /** @type {string[]} */
    apps: [],
    ids: () => [...Object.keys(makers)],
    /** @param {string} id */
    has: (id) => Object.hasOwn(makers, id),
    /** @param {string} id */
    get(id) {
      let tile = made.get(id);
      if (!tile) {
        tile = makers[id]();
        tile.el.dataset.tile = id;
        made.set(id, tile);
        room.observe(tile.el);
      }
      return tile;
    },
    stop: () => made.forEach((tile) => { room.unobserve(tile.el); if (tile.stop) tile.stop(); }),
  };
  api.store().then((data) => {
    internet.set(defaultBrowser(data));
    for (const app of homeApps(data)) {
      makers[`app:${app.id}`] = () => ({ el: appTile(app) });
      set.apps.push(`app:${app.id}`);
    }
  }).catch(() => {}).then(appsLoaded);
  return set;
}

/** @param {HTMLElement} root */
export function renderCategory(root) {
  const category = CATEGORIES.find((c) => c.id === state.part) || CATEGORIES[0];
  return tilePage(root, category.id, category.name, (apps) => (category.id === 'apps' ? [...category.tiles.slice(0, -1), ...apps, 'store'] : category.tiles));
}

/** @param {HTMLElement} root */
export function renderHome(root) { return tilePage(root, 'home', '', () => STANDARD); }

/** @param {HTMLElement} root @param {string} page @param {string} title @param {(apps: string[]) => string[]} standard its tiles until someone changes them */
function tilePage(root, page, title, standard) {
  const who = state.member;
  const owner = who ? who.grevId : 'family';
  const grid = h('div', { class: title ? 'tiles category-tiles' : 'tiles' });
  /** @type {{ shown?: string[] | null, hidden?: string[] | null, sizes?: Record<string, string> | null, looks?: Record<string, Record<string, string>> | null }} */
  let layout = {};
  const tiles = tileSet(() => { editButton.disabled = false; if (grid.isConnected) paintSaved(); });
  /** Tile ids on the page, in order. It can name an app that hasn't loaded yet or was removed. @type {string[]} */
  let shown = [];
  /** The resized ones. @type {Record<string, string>} */
  let sizes = {};
  /** The restyled ones. @type {Record<string, Record<string, string>>} */
  let looks = {};
  let editing = false;
  const paintSaved = () => { shown = [...arrange(layout, standard(tiles.apps))]; sizes = { ...layout.sizes }; looks = { ...layout.looks, clock: { ...oldClock(owner), ...(layout.looks || {}).clock } }; paint(); };

  /** @param {string} id @param {HTMLElement} el @returns {number[]} columns and rows */
  const sizeOf = (id, el) => (sizes[id] || (!title && HOME_SIZES[id]) || (el.classList.contains('wide') ? '4x2' : '2x2')).split('x').map(Number);
  /** @param {string} id @param {HTMLElement} el */
  function fit(id, el) {
    const [columns, rows] = sizeOf(id, el);
    el.style.gridColumn = `span ${columns}`;
    el.style.gridRow = `span ${rows}`;
  }

  /** A corner to pull, to make a tile bigger or smaller. @param {string} id @param {HTMLElement} el */
  function corner(id, el) {
    /** @type {{ x: number, y: number, from: number[] } | null} */
    let pull = null;
    const handle = h('span', { class: 'tile-size', 'aria-label': 'Resize' }, '⤡');
    handle.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      pull = { x: e.clientX, y: e.clientY, from: sizeOf(id, el) };
    });
    handle.addEventListener('pointermove', (e) => {
      if (!pull) return;
      const gap = parseFloat(getComputedStyle(grid).columnGap);
      const row = parseFloat(getComputedStyle(grid).gridTemplateRows) + gap;
      const columns = pull.from[0] + Math.round((e.clientX - pull.x) / ((grid.clientWidth + gap) / COLUMNS));
      const rows = pull.from[1] + Math.round((e.clientY - pull.y) / row);
      sizes[id] = `${Math.min(COLUMNS, Math.max(1, columns))}x${Math.min(ROWS, Math.max(1, rows))}`;
      fit(id, el);
    });
    for (const end of ['pointerup', 'pointercancel']) handle.addEventListener(end, () => { pull = null; });
    return handle;
  }

  function paint() {
    const on = shown.filter(tiles.has);
    const off = editing ? tiles.ids().filter((id) => !on.includes(id)) : [];
    grid.classList.toggle('editing', editing);
    const scrolled = grid.scrollTop;
    grid.replaceChildren(...[...on, ...off].map((id) => {
      const tile = tiles.get(id);
      const { el } = tile;
      fit(id, el);
      dress(el, looks[id] || {});
      tell(tile, looks[id] || {});
      const hidden = !on.includes(id);
      el.classList.toggle('tile-hidden', hidden);
      el.querySelectorAll('.tile-edit, .tile-size').forEach((x) => x.remove());
      if (editing) {
        el.append(h('span', { class: 'tile-edit', onPointerdown: (/** @type {Event} */ e) => e.stopPropagation(), onClick: (/** @type {Event} */ e) => {
          e.stopPropagation();
          shown = hidden ? [...shown, id] : shown.filter((x) => x !== id);
          paint();
        } }, hidden ? '＋' : '✕', h('span', null, hidden ? ' Add' : ' Remove')), hidden ? '' : corner(id, el));
      }
      return el;
    }));
    grid.scrollTop = scrolled;
  }

  /** Held, or tapped while editing: its size, colours and so on. @param {string} id */
  function restyle(id) {
    const tile = tiles.get(id);
    const { el } = tile;
    const name = el.querySelector('.label, .medium');
    let changed = false;
    chooseLook(el, { name: id === 'clock' ? 'Clock' : (name && name.textContent) || 'Tile', look: looks[id] || {}, size: sizeOf(id, el).join('x'), own: tile.choices || OPENER_SHOWN }, (look, size) => {
      changed = true;
      looks[id] = look;
      if (size !== sizeOf(id, el).join('x')) sizes[id] = size;
      fit(id, el);
      dress(el, look);
      tell(tile, look);
    }, () => { if (changed && !editing) save(); });
  }

  async function load() {
    layout = (await api.layout(page, owner)).layout;
    if (grid.isConnected) paintSaved();
  }
  load().catch(() => {});

  // ---- drag and drop (edit mode): hold a tile and move it ----
  /** @type {{ el: HTMLElement, id: number, startX: number, startY: number, moved: boolean } | null} */
  let drag = null;
  let holding = 0;
  grid.addEventListener('pointerdown', (e) => {
    const el = /** @type {HTMLElement | null} */ (e.target instanceof Element ? e.target.closest('[data-tile]') : null);
    if (!el) return;
    if (!editing) { // held still, it opens its choices
      const { clientX: x, clientY: y } = e;
      clearTimeout(holding);
      const move = (/** @type {PointerEvent} */ m) => { if (Math.hypot(m.clientX - x, m.clientY - y) > 15) stop(); };
      const stop = () => {
        clearTimeout(holding);
        window.removeEventListener('pointermove', move);
        for (const end of ['pointerup', 'pointercancel']) window.removeEventListener(end, stop);
      };
      holding = window.setTimeout(() => { stop(); if (editButton.disabled || !grid.isConnected) return; dontTap(); restyle(el.dataset.tile || ''); }, 600);
      window.addEventListener('pointermove', move);
      for (const end of ['pointerup', 'pointercancel']) window.addEventListener(end, stop);
      return;
    }
    e.preventDefault();
    drag = { el, id: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false };
    grid.setPointerCapture(e.pointerId);
  });
  grid.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 12) return;
    drag.moved = true;
    drag.el.classList.add('dragging');
    drag.el.style.transform = `translate(${dx}px, ${dy}px)`;
    drag.el.style.pointerEvents = 'none';
    const under = /** @type {HTMLElement | null} */ (document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-tile]') || null);
    drag.el.style.pointerEvents = '';
    if (!under || under === drag.el) return;
    const rect = under.getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2 || e.clientY > rect.bottom - 10;
    const before = drag.el.getBoundingClientRect();
    under[after ? 'after' : 'before'](drag.el);
    // Keep the tile under the finger after the grid moves it.
    const now = drag.el.getBoundingClientRect();
    drag.startX += now.left - before.left;
    drag.startY += now.top - before.top;
    drag.el.style.transform = `translate(${e.clientX - drag.startX}px, ${e.clientY - drag.startY}px)`;
  });
  const drop = (/** @type {PointerEvent} */ e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.el.classList.remove('dragging');
    drag.el.style.transform = '';
    if (drag.moved) {
      const order = [...grid.querySelectorAll('[data-tile]')].map((el) => /** @type {HTMLElement} */ (el).dataset.tile || '');
      shown = [...order.filter((id) => shown.includes(id)), ...shown.filter((id) => !order.includes(id))];
    } else if (e.type === 'pointerup' && shown.includes(drag.el.dataset.tile || '')) restyle(drag.el.dataset.tile || '');
    drag = null;
  };
  grid.addEventListener('pointerup', drop);
  grid.addEventListener('pointercancel', drop);
  // In edit mode a tap shouldn't open the tile.
  grid.addEventListener('click', (e) => { if (editing && !(e.target instanceof Element && e.target.closest('.tile-edit'))) { e.stopPropagation(); e.preventDefault(); } }, true);

  const editButton = /** @type {HTMLButtonElement} */ (h('button', { disabled: true, onClick: () => setEditing(!editing) }, '✏️ Edit'));
  async function save() {
    try {
      ({ layout } = await api.saveLayout(page, owner, shown, tiles.ids().filter((id) => !shown.includes(id)), sizes, looks));
      localStorage.removeItem(`clock-${owner}`);
      toast('Saved');
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  }
  /** @param {boolean} on */
  async function setEditing(on) {
    if (!on) await save();
    if (!grid.isConnected) return;
    editing = on;
    editButton.textContent = on ? '✓ Done' : '✏️ Edit';
    editButton.className = on ? 'primary' : '';
    if (on) toast(`Tap a tile to change how it looks, or drag it to move it. ${who ? `This is ${who.name}'s page.` : 'This is the family page.'}`);
    barActions(...(on ? [
      h('button', { onClick: editSidePanel }, 'Side bar'),
      h('button', { class: 'ghost', onClick: async () => {
        await api.resetLayout(page, owner).catch(() => {});
        await load().catch(() => {});
        toast(who ? "Back to the family's page" : 'Back to the standard page');
      } }, '↺ Reset'),
    ] : []), editButton);
    paint();
  }

  barActions(editButton);
  root.append(h('div', { class: 'screen' }, title ? h('h1', null, title) : '', grid));
  paintSaved();

  return tiles.stop;
}
