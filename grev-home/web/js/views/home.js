// @ts-check
// The home page (a few tiles worth a glance) and the category pages that hold everything else.
// "Edit" lets each family member (or the family as a whole) choose which tiles are on each page, and their order.
import { tileMoments } from '../tile-moments.js';
import { api } from '../api.js';
import { h, dontTap, toast, zoomOf } from '../ui.js';
import { state, go } from '../main.js';
import { CATEGORIES, editSidePanel } from '../side-panel.js';
import { barActions } from '../status-bar.js';
import { FEATURES, arrange } from '../features.js';
import { clockTile, weatherTile, launchTile, agendaTile, choresTile, dinnerTile, notesTile, weekTile, frameTile, dressOpener, ICON_GROUP, ICON_SHOWN, OPENER_SHOWN, SKY_GROUP } from '../tiles.js';
import { openRecords } from './family.js';
import { organiserScreen } from './organiser.js';
import { editLockScreen } from '../lock-scene.js';
import { appIcon, homeApps, openApp, defaultBrowser } from '../apps.js';
import { chooseLook, dress, emojiOf } from '../tile-look.js';
import { SCENE_CHOICES, hasScene, setScene } from '../tile-scenes.js';

/**
 * @typedef {{ el: HTMLElement, stop?: () => void, choices?: import('../tile-look.js').Choice[] | ((look: Record<string, string>) => import('../tile-look.js').Choice[]), restyle?: (look: Record<string, string>) => void }} Tile
 *   choices: its own, kept with its look and passed to restyle
 */

/** What the home page shows until someone changes it. */
const STANDARD = ['clock', 'weather', 'agenda', 'chores', 'dinner'];
/** Columns and rows, for tiles that haven't been resized. The screen is 8 across. @type {Record<string, string>} */
const HOME_SIZES = { agenda: '4x4', chores: '4x2', dinner: '4x2', frame: '4x4' };
/** The tiles that show something, for adding them. @type {Record<string, [string, string, string]>} */
const GLANCE = {
  clock: ['🕐', 'Clock', 'The time, with the sun or moon'], weather: ['🌤️', 'Weather', 'Now and the days ahead'], frame: ['🖼️', 'Photo frame', 'An album, or one photo'],
  agenda: ['📅', 'Coming up', 'What’s on today and tomorrow'], chores: ['🧹', 'Chores', 'What’s left, and who’s winning'], dinner: ['🍲', 'Dinner', 'What’s for tea tonight'],
  notes: ['📝', 'Message board', 'Notes for the family'], week: ['⏳', 'Next two weeks', 'Birthdays, plants and parcels'],
};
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
  else {
    const { el } = tile;
    dressOpener(el, look);
    const [icon, name] = [el.querySelector('.icon, .app-icon'), el.querySelector('.medium')];
    el.dataset.name = el.dataset.name || (name && name.textContent) || '';
    if (name) name.textContent = look.title || el.dataset.name;
    // Its own icon is only hidden, as it can load later.
    const own = el.querySelector('.own-icon');
    if (own) own.remove();
    if (icon) icon.classList.toggle('replaced', !!look.emoji);
    if (icon && look.emoji) icon.after(h('span', { class: 'icon own-icon' }, emojiOf(look.emoji)));
  }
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

/** Each page as it was last, so it's right from the start. @type {Map<string, any>} */
const layouts = new Map();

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
    ...Object.fromEntries(Object.entries(FEATURES).map(([id, f]) => [id, () => launchTile(id, f.icon, f.name, f.about, f.open)])),
    clock: () => clockTile(status.timeFormat),
    weather: () => weatherTile(() => go('weather')),
    agenda: () => agendaTile(status.members, status.timeFormat, () => go('calendar')),
    chores: () => choresTile(status.members, () => organiserScreen('chores')),
    dinner: () => dinnerTile(() => go('meals')),
    notes: () => notesTile(() => openRecords('note')),
    week: () => weekTile(() => openRecords('countdown')),
    frame: () => frameTile(status.timeFormat),
    browser: () => internet,
  };
  /** @type {Map<string, Tile>} */
  const made = new Map();
  const set = {
    /** @type {string[]} */
    apps: [],
    /** @type {Record<string, import('../apps.js').StoreApp>} */
    store: {},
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
      set.store[`app:${app.id}`] = app;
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
  let layout = layouts.get(`${page} ${owner}`) || {};
  let loaded = layouts.has(`${page} ${owner}`);
  let withApps = false;
  const tiles = tileSet(() => { withApps = true; if (grid.isConnected) paintSaved(); });
  /** Tile ids on the page, in order. It can name an app that hasn't loaded yet or was removed. @type {string[]} */
  let shown = [];
  /** The resized ones. @type {Record<string, string>} */
  let sizes = {};
  /** The restyled ones. @type {Record<string, Record<string, string>>} */
  let looks = {};
  let editing = false;
  const paintSaved = () => {
    if (!loaded) return; // or the standard tiles would show for a moment
    editButton.disabled = !withApps;
    shown = [...arrange(layout, standard(tiles.apps))]; sizes = { ...layout.sizes }; looks = { ...layout.looks, clock: { ...oldClock(owner), ...(layout.looks || {}).clock } };
    paint();
  };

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
      const [gap, zoom] = [parseFloat(getComputedStyle(grid).columnGap), zoomOf(grid)];
      const row = parseFloat(getComputedStyle(grid).gridTemplateRows) + gap;
      const columns = pull.from[0] + Math.round((e.clientX - pull.x) / ((grid.clientWidth + gap) * zoom / COLUMNS));
      const rows = pull.from[1] + Math.round((e.clientY - pull.y) / (row * zoom));
      sizes[id] = `${Math.min(COLUMNS, Math.max(1, columns))}x${Math.min(ROWS, Math.max(1, rows))}`;
      fit(id, el);
    });
    for (const end of ['pointerup', 'pointercancel']) handle.addEventListener(end, () => { pull = null; });
    return handle;
  }

  function paint() {
    const on = shown.filter(tiles.has);
    grid.classList.toggle('editing', editing);
    const scrolled = grid.scrollTop;
    const now = on.map((id) => {
      const tile = tiles.get(id);
      const { el } = tile;
      fit(id, el);
      dress(el, looks[id] || {});
      tell(tile, looks[id] || {});
      setScene(el, id, looks[id], tiles.store[id]);
      el.querySelectorAll('.tile-edit, .tile-size, .tile-move').forEach((x) => x.remove());
      if (editing) {
        el.append(h('span', { class: 'tile-edit', onPointerdown: (/** @type {Event} */ e) => e.stopPropagation(), onClick: (/** @type {Event} */ e) => {
          e.stopPropagation();
          shown = shown.filter((x) => x !== id);
          paint();
        } }, '✕', h('span', null, ' Remove')), corner(id, el), mover(el));
      }
      return el;
    });
    // Put back on the page, they'd start their animations again.
    if (editing || now.length !== grid.children.length || now.some((el, i) => el !== grid.children[i])) grid.replaceChildren(...now, editing ? h('button', { class: 'tile add-tile', onClick: addTiles }, h('span', { class: 'icon' }, '＋'), h('div', { class: 'medium' }, 'Add tiles')) : '');
    grid.scrollTop = scrolled;
  }

  /** Every tile there is, in groups. Tapping one puts it on the page, or takes it off. */
  function addTiles() {
    const groups = [{ id: 'glance', icon: '👀', name: 'At a glance', tiles: Object.keys(GLANCE) },
      ...CATEGORIES.map((c) => ({ ...c, tiles: [...c.tiles.filter((id) => !GLANCE[id]), ...(c.id === 'apps' ? tiles.apps : [])] })),
      { id: 'more', icon: '➕', name: 'More', tiles: Object.keys(FEATURES).filter((id) => !GLANCE[id] && !CATEGORIES.some((c) => c.tiles.includes(id))) }];
    let open = groups[0];
    let added = '';
    const close = () => {
      layer.remove();
      const el = added && grid.querySelector(`[data-tile="${added}"]`);
      if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    const layer = h('div', { class: 'assistant-layer look-layer', onClick: (/** @type {Event} */ e) => { if (e.target === layer) close(); } });
    const tabs = h('div', { class: 'choices' });
    const list = h('div', { class: 'look-options add-list' });
    const draw = () => {
      tabs.replaceChildren(...groups.map((g) => h('button', { class: g === open ? 'choice on' : 'choice', onClick: () => { open = g; list.scrollTop = 0; draw(); } }, `${g.icon} ${g.name}`)));
      list.replaceChildren(...open.tiles.filter(tiles.has).map((id) => {
        const on = shown.includes(id);
        const app = tiles.store[id];
        const [icon, name, about] = app ? [appIcon(app), app.name, app.summary] : GLANCE[id] || [FEATURES[id].icon, FEATURES[id].name, FEATURES[id].about];
        return h('button', { class: on ? 'add-choice on' : 'add-choice', onClick: () => {
          shown = on ? shown.filter((x) => x !== id) : [...shown, id];
          added = on ? '' : id;
          paint();
          draw();
        } }, h('span', { class: 'icon' }, icon), h('span', { class: 'text' }, h('b', null, name), h('small', null, about)), h('span', { class: 'tick' }, on ? '✓' : '＋'));
      }));
    };
    draw();
    layer.append(h('div', { class: 'sheet look-sheet' }, h('h2', null, 'Add tiles'), tabs, list, h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: close }, 'Done'))));
    document.body.append(layer);
  }

  /** Held, or tapped while editing: its size, colours and so on. @param {string} id */
  function restyle(id) {
    const tile = tiles.get(id);
    const { el } = tile;
    const name = el.querySelector('.label, .medium');
    /** @param {NonNullable<Tile['choices']>} own @returns {(look: Record<string, string>) => import('../tile-look.js').Choice[]} */
    const withScene = (own) => (look) => [...(id !== 'weather' && hasScene(id, tiles.store[id]?.colour) ? SCENE_CHOICES : []), ...(typeof own === 'function' ? own(look) : own)];
    let changed = false;
    chooseLook(el, { name: id === 'clock' ? 'Clock' : (name && name.textContent) || 'Tile', look: looks[id] || {}, size: sizeOf(id, el).join('x'), groups: { 'Moving picture': SCENE_CHOICES.map(([what]) => what), Icon: ICON_GROUP, Sky: SKY_GROUP }, rest: 'What it shows', own: withScene(tile.choices || [...OPENER_SHOWN, ...ICON_SHOWN,
      ['brand', id === 'browser' ? 'Browser badge' : (tiles.store[id]?.name || 'App') + ' badge', [['', 'Logo'], ['round', 'Round logo'], ['large', 'Large logo']]]]) }, (look, size) => {
      changed = true;
      looks[id] = look;
      if (size !== sizeOf(id, el).join('x')) sizes[id] = size;
      fit(id, el);
      dress(el, look);
      tell(tile, look);
      setScene(el, id, look, tiles.store[id]);
    }, () => { if (changed && !editing) save(); });
  }

  async function load() {
    layout = (await api.layout(page, owner)).layout;
    layouts.set(`${page} ${owner}`, layout);
    loaded = true;
    if (grid.isConnected) paintSaved();
  }
  load().catch(() => { loaded = true; if (grid.isConnected) paintSaved(); });

  // Held still, a tile opens its choices.
  let holding = 0;
  grid.addEventListener('pointerdown', (e) => {
    const el = /** @type {HTMLElement | null} */ (e.target instanceof Element ? e.target.closest('[data-tile]') : null);
    clearTimeout(holding);
    if (!el || editing) return;
    const { clientX: x, clientY: y } = e;
    const move = (/** @type {PointerEvent} */ m) => { if (Math.hypot(m.clientX - x, m.clientY - y) > 40) stop(); };
    const stop = () => {
      clearTimeout(holding);
      window.removeEventListener('pointermove', move);
      for (const end of ['pointerup', 'pointercancel']) window.removeEventListener(end, stop);
    };
    holding = window.setTimeout(() => { stop(); if (editButton.disabled || !grid.isConnected) return; dontTap(); restyle(el.dataset.tile || ''); }, 600);
    window.addEventListener('pointermove', move);
    for (const end of ['pointerup', 'pointercancel']) window.addEventListener(end, stop);
  });

  // ---- moving tiles (edit mode), by their handle: a finger anywhere else on one scrolls the page ----
  /** @type {{ el: HTMLElement, startX: number, startY: number, x: number, y: number, swapX: number, swapY: number } | null} */
  let drag = null;
  const follow = () => { if (drag) drag.el.style.transform = `translate(${(drag.x - drag.startX) / zoomOf(drag.el)}px, ${(drag.y - drag.startY) / zoomOf(drag.el)}px)`; };
  /** @param {HTMLElement} el */
  function mover(el) {
    const handle = h('span', { class: 'tile-move', 'aria-label': 'Move' }, '✥');
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (drag) return;
      const { clientX: x, clientY: y } = e;
      drag = { el, startX: x, startY: y, x, y, swapX: x, swapY: y };
      el.classList.add('dragging');
      // The grid has it, as the handle moves about the page with its tile.
      grid.setPointerCapture(e.pointerId);
      requestAnimationFrame(nearEdge);
    });
    return handle;
  }
  grid.addEventListener('pointermove', (e) => {
    if (!drag) return;
    [drag.x, drag.y] = [e.clientX, e.clientY];
    follow();
    swap();
  });
  /** Puts the tile where it's held, once the finger has gone far enough that it won't jump straight back. */
  function swap() {
    if (!drag || Math.hypot(drag.x - drag.swapX, drag.y - drag.swapY) < 40) return;
    const { el, x, y } = drag;
    el.style.pointerEvents = 'none';
    const under = /** @type {HTMLElement | null} */ (document.elementFromPoint(x, y)?.closest('[data-tile]') || null);
    el.style.pointerEvents = '';
    if (!under || under === el) return;
    const order = [...grid.children];
    const before = el.getBoundingClientRect();
    under[order.indexOf(el) < order.indexOf(under) ? 'after' : 'before'](el);
    [drag.swapX, drag.swapY] = [x, y];
    // Keep the tile under the finger after the grid moves it.
    const now = el.getBoundingClientRect();
    drag.startX += now.left - before.left;
    drag.startY += now.top - before.top;
    follow();
  }
  /** Scrolls while a tile is held near the top or bottom. */
  function nearEdge() {
    if (!drag || !grid.isConnected) return;
    const { top, bottom } = grid.getBoundingClientRect();
    const by = drag.y < top + 90 ? -12 : drag.y > bottom - 90 ? 12 : 0;
    const was = grid.scrollTop;
    if (by) grid.scrollTop += by;
    const gone = (grid.scrollTop - was) * zoomOf(grid);
    if (gone) { drag.startY -= gone; drag.swapY -= gone; follow(); swap(); }
    requestAnimationFrame(nearEdge);
  }
  const drop = () => {
    if (!drag) return;
    const { el } = drag;
    drag = null;
    el.classList.remove('dragging');
    el.style.transform = '';
    const order = [...grid.querySelectorAll('[data-tile]')].map((x) => /** @type {HTMLElement} */ (x).dataset.tile || '');
    shown = [...order, ...shown.filter((x) => !order.includes(x))];
  };
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) grid.addEventListener(end, drop);
  // In edit mode a tap opens the tile's choices instead of the tile.
  grid.addEventListener('click', (e) => {
    const on = editing && e.target instanceof Element ? e.target : null;
    if (!on || on.closest('.tile-edit, .add-tile')) return;
    e.stopPropagation();
    e.preventDefault();
    const el = /** @type {HTMLElement | null} */ (on.closest('[data-tile]'));
    if (el && !on.closest('.tile-move, .tile-size')) restyle(el.dataset.tile || '');
  }, true);

  const editButton = /** @type {HTMLButtonElement} */ (h('button', { disabled: true, onClick: () => setEditing(!editing) }, '✏️ Edit'));
  async function save() {
    try {
      ({ layout } = await api.saveLayout(page, owner, shown, tiles.ids().filter((id) => !shown.includes(id)), sizes, looks));
      layouts.set(`${page} ${owner}`, layout);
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
    if (on) toast(`Tap a tile to change how it looks, or drag its ✥ to move it. ${who ? `This is ${who.name}'s page.` : 'This is the family page.'}`);
    barActions(...(on ? [
      h('button', { onClick: addTiles }, '＋ Add'),
      h('button', { onClick: editSidePanel }, 'Side bar'),
      h('button', { onClick: editLockScreen }, 'Lock screen'),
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

  const stopMoments = tileMoments(grid);
  return () => { stopMoments(); tiles.stop(); };
}
