// @ts-check
// The home page (a few tiles worth a glance) and the category pages that hold everything else.
// "Edit" lets each family member (or the family as a whole) choose which tiles are on each page, and their order.
import { api } from '../api.js';
import { h, toast } from '../ui.js';
import { state, go } from '../main.js';
import { CATEGORIES, editSidePanel } from '../side-panel.js';
import { barActions } from '../status-bar.js';
import { FEATURES, arrange } from '../features.js';
import { clockTile, weatherTile, launchTile, agendaTile, choresTile, dinnerTile, notesTile, weekTile } from '../tiles.js';
import { openRecords } from './family.js';
import { organiserScreen } from './organiser.js';
import { appIcon, homeApps, openApp, defaultBrowser } from '../apps.js';

/** What the home page shows until someone changes it. */
const STANDARD = ['clock', 'weather', 'agenda', 'chores', 'dinner'];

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
  const icon = h('span', { class: 'icon' }, '🦊');
  const sub = h('div', { class: 'small' }, 'Firefox');
  const el = h('button', { class: 'tile launch', onClick: () => (browser ? openApp(browser) : go('store')) },
    icon, h('div', { class: 'medium' }, 'Internet'), sub);
  return { el, set: (app) => { browser = app; if (app) { icon.textContent = app.icon; sub.textContent = app.name; } } };
}

/**
 * Every tile there is, made when it is first shown. GrevStore apps join once their list has loaded.
 * @param {() => void} appsLoaded
 */
function tileSet(appsLoaded) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const internet = browserTile();
  /** @type {Record<string, () => { el: HTMLElement, stop?: () => void }>} */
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
  /** @type {Map<string, { el: HTMLElement, stop?: () => void }>} */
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
      }
      return tile.el;
    },
    stop: () => made.forEach((tile) => tile.stop && tile.stop()),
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
  const category = CATEGORIES.find((c) => c.id === state.category) || CATEGORIES[0];
  return tilePage(root, category.id, category.name, (apps) => (category.id === 'apps' ? [...category.tiles.slice(0, -1), ...apps, 'store'] : category.tiles));
}

/** @param {HTMLElement} root */
export function renderHome(root) { return tilePage(root, 'home', '', () => STANDARD); }

/** @param {HTMLElement} root @param {string} page @param {string} title @param {(apps: string[]) => string[]} standard its tiles until someone changes them */
function tilePage(root, page, title, standard) {
  const who = state.member;
  const owner = who ? who.grevId : 'family';
  const grid = h('div', { class: title ? 'tiles category-tiles' : 'tiles' });
  /** @type {{ shown?: string[] | null, hidden?: string[] | null }} */
  let layout = {};
  const tiles = tileSet(() => { editButton.disabled = false; if (grid.isConnected) paintSaved(); });
  /** Tile ids on the page, in order. It can name an app that hasn't loaded yet or was removed. @type {string[]} */
  let shown = [];
  let editing = false;
  const paintSaved = () => { shown = [...arrange(layout, standard(tiles.apps))]; paint(); };

  function paint() {
    const on = shown.filter(tiles.has);
    const off = editing ? tiles.ids().filter((id) => !on.includes(id)) : [];
    grid.classList.toggle('editing', editing);
    const scrolled = grid.scrollTop;
    const draw = (/** @type {string[]} */ ids) => grid.replaceChildren(...ids.map((id) => {
      const el = tiles.get(id);
      const hidden = !on.includes(id);
      el.classList.toggle('tile-hidden', hidden);
      el.querySelector('.tile-edit')?.remove();
      if (editing) {
        el.append(h('span', { class: 'tile-edit', onPointerdown: (/** @type {Event} */ e) => e.stopPropagation(), onClick: (/** @type {Event} */ e) => {
          e.stopPropagation();
          shown = hidden ? [...shown, id] : shown.filter((x) => x !== id);
          paint();
        } }, hidden ? '＋ Add' : '✕ Remove'));
      }
      return el;
    }));
    // While editing, the tiles keep the height they have without the edit bar and the tiles that aren't on the page.
    grid.style.gridAutoRows = '';
    editBar.style.display = 'none';
    draw(on);
    const height = getComputedStyle(grid).gridTemplateRows.split(' ')[0];
    editBar.style.display = '';
    if (!editing) return;
    if (on.length) grid.style.gridAutoRows = height;
    draw([...on, ...off]);
    grid.scrollTop = scrolled;
  }

  async function load() {
    layout = (await api.layout(page, owner)).layout;
    if (grid.isConnected) paintSaved();
  }
  load().catch(() => {});

  // ---- drag and drop (edit mode): hold a tile and move it ----
  /** @type {{ el: HTMLElement, id: number, startX: number, startY: number, moved: boolean } | null} */
  let drag = null;
  grid.addEventListener('pointerdown', (e) => {
    if (!editing) return;
    const el = /** @type {HTMLElement | null} */ (e.target instanceof Element ? e.target.closest('[data-tile]') : null);
    if (!el) return;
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
    }
    drag = null;
  };
  grid.addEventListener('pointerup', drop);
  grid.addEventListener('pointercancel', drop);
  // In edit mode a tap shouldn't open the tile.
  grid.addEventListener('click', (e) => { if (editing && !(e.target instanceof Element && e.target.closest('.tile-edit'))) { e.stopPropagation(); e.preventDefault(); } }, true);

  const editButton = /** @type {HTMLButtonElement} */ (h('button', { disabled: true, onClick: () => setEditing(!editing) }, '✏️ Edit'));
  const editBar = h('div', { class: 'edit-bar' });
  /** @param {boolean} on */
  async function setEditing(on) {
    if (!on) {
      try {
        ({ layout } = await api.saveLayout(page, owner, shown, tiles.ids().filter((id) => !shown.includes(id))));
        toast('Saved');
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    }
    editing = on;
    editButton.textContent = on ? '✓ Done' : '✏️ Edit';
    editButton.className = on ? 'primary' : '';
    editBar.replaceChildren(...(on ? [
      h('span', { class: 'muted' }, `Add or remove tiles, or hold and drag to move them. ${who ? `This is ${who.name}'s page.` : 'This is the family page (unlock as someone to make your own).'}`),
      h('span', { class: 'spacer' }),
      h('button', { onClick: editSidePanel }, 'Side bar'),
      h('button', { class: 'ghost', onClick: async () => {
        await api.resetLayout(page, owner).catch(() => {});
        await load().catch(() => {});
        toast(who ? "Back to the family's page" : 'Back to the standard page');
      } }, '↺ Reset'),
    ] : []));
    paint();
  }

  barActions(editButton);
  root.append(h('div', { class: 'screen' }, title ? h('h1', null, title) : '', editBar, grid));
  paintSaved();

  return tiles.stop;
}
