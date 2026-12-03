// @ts-check
// The home page (a few tiles worth a glance) and the category pages that hold everything else.
// "Edit" lets each family member (or the family as a whole) choose which tiles are on their home page, and their order.
import { api } from '../api.js';
import { h, avatar, toast } from '../ui.js';
import { state, go } from '../main.js';
import { CATEGORIES } from '../side-panel.js';
import { clockTile, weatherTile, launchTile, agendaTile, choresTile, dinnerTile, notesTile, weekTile } from '../tiles.js';
import { openRecords } from './family.js';
import { organiserScreen } from './organiser.js';
import { appIcon, homeApps, openApp, defaultBrowser } from '../apps.js';
import { askLabel, openAssistant } from '../assistant.js';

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
    clock: () => clockTile(status.timeFormat),
    weather: () => weatherTile(() => go('weather')),
    agenda: () => agendaTile(status.members, status.timeFormat, () => go('calendar')),
    chores: () => choresTile(status.members, () => organiserScreen('chores')),
    dinner: () => dinnerTile(() => organiserScreen('meals')),
    notes: () => notesTile(() => openRecords('note')),
    week: () => weekTile(() => openRecords('countdown')),
    today: () => launchTile('☀️', 'Today', 'The day at a glance', () => go('today')),
    calendar: () => launchTile('📅', 'Calendar', 'Family calendar', () => go('calendar')),
    school: () => launchTile('📚', 'School', 'Homework, lunches and holidays', () => go('school')),
    'weather-page': () => launchTile('🌦️', 'Weather', 'Today and the week ahead', () => go('weather')),
    lists: () => launchTile('🛒', 'Lists', 'Shopping and to-dos', () => organiserScreen('lists')),
    stock: () => launchTile('🥫', 'Home supplies', 'Food, toilet roll, nappies and more', () => go('stock')),
    timers: () => launchTile('⏲️', 'Timers', 'Cooking, teeth, screen time', () => go('kitchen')),
    videos: () => launchTile('▶️', 'YouTube Kitchen', 'Cooking videos, with timers', () => go('videos')),
    routines: () => launchTile('🌅', 'Routines', 'Morning and bedtime, step by step', () => go('routines')),
    money: () => launchTile('🐷', 'Pocket money', 'Pocket money and saving up', () => go('money')),
    votes: () => launchTile('🗳️', 'Family votes', "What's for tea? Film night?", () => go('votes')),
    hub: () => launchTile('📌', 'Family hub', 'Reminders, contacts, bins and more', () => go('hub')),
    smarthome: () => launchTile('💡', 'Smart home', 'Lights, heating, plugs', () => go('smarthome')),
    guests: () => launchTile('👋', 'Guests', 'Guest Wi-Fi and notes for the babysitter', () => go('guests')),
    files: () => launchTile('🗂️', 'Files', 'For admins: USB sticks and files', () => go('files')),
    browser: () => internet,
    photos: () => launchTile('🖼️', 'Photos', 'Family photos and videos', () => go('photos')),
    radio: () => launchTile('📻', 'Radio', 'Internet radio stations', () => go('radio')),
    store: () => launchTile('🛍️', 'GrevStore', 'Add apps like Netflix', () => go('store')),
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
    appsLoaded();
  }).catch(() => {});
  return set;
}

/** One category's page: all its tiles. @param {HTMLElement} root */
export function renderCategory(root) {
  const category = CATEGORIES.find((c) => c.id === state.category) || CATEGORIES[0];
  const grid = h('div', { class: 'tiles category-tiles' });
  const tiles = tileSet(() => { if (grid.isConnected) paint(); });
  function paint() {
    const ids = [...category.tiles];
    if (category.id === 'apps') ids.splice(ids.indexOf('store'), 0, ...tiles.apps);
    grid.replaceChildren(...ids.map(tiles.get));
  }
  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('h1', null, category.name), h('span', { class: 'spacer' }),
      h('button', { class: 'ask-grev', onClick: openAssistant }, askLabel())),
    grid));
  paint();
  return tiles.stop;
}

/** @param {HTMLElement} root */
export function renderHome(root) {
  const who = state.member;
  const owner = who ? who.grevId : 'family';
  const grid = h('div', { class: 'tiles' });
  const tiles = tileSet(() => { if (grid.isConnected) paint(); });
  /** Tile ids on the home page, in order. It can name an app that hasn't loaded yet or was removed. */
  let shown = [...STANDARD];
  let editing = false;

  function paint() {
    const on = shown.filter(tiles.has);
    const off = editing ? tiles.ids().filter((id) => !on.includes(id)) : [];
    grid.classList.toggle('editing', editing);
    grid.replaceChildren(...[...on, ...off].map((id) => {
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
  }

  /** The saved home page. One saved before there were categories only says which tiles were hidden. */
  async function load() {
    const { layout } = await api.homeLayout(owner);
    shown = layout.shown || STANDARD.filter((id) => !(layout.hidden || []).includes(id));
    if (grid.isConnected) paint();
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

  const editButton = h('button', { onClick: () => setEditing(!editing) }, '✏️ Edit');
  const editBar = h('div', { class: 'edit-bar' });
  /** @param {boolean} on */
  async function setEditing(on) {
    if (!on) {
      try {
        await api.saveHomeLayout(owner, shown);
        toast(who ? `Saved your home page, ${who.name}` : 'Saved the family home page');
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    }
    editing = on;
    editButton.textContent = on ? '✓ Done' : '✏️ Edit';
    editButton.className = on ? 'primary' : '';
    editBar.replaceChildren(...(on ? [
      h('span', { class: 'muted' }, `Add or remove tiles, or hold and drag to move them. ${who ? `This is ${who.name}'s home page.` : 'This is the family home page (unlock as someone to make your own).'}`),
      h('button', { class: 'ghost', onClick: async () => {
        await api.resetHomeLayout(owner).catch(() => {});
        await load().catch(() => {});
        toast(who ? "Back to the family's home page" : 'Back to the standard home page');
      } }, '↺ Reset'),
    ] : []));
    paint();
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      h('img', { src: 'assets/grev-home-wordmark.png', alt: 'Grev Home' }),
      h('span', { class: 'spacer' }),
      h('button', { class: 'chip', 'aria-label': 'Account settings', onClick: () => go('account') }, who ? avatar(who) : h('span', { class: 'avatar', style: { background: 'linear-gradient(135deg,#2fc7ff,#8b5cf6)' } }, '🏠'), who ? who.name : 'Family'),
      editButton,
      h('button', { class: 'ask-grev', onClick: openAssistant }, askLabel())),
    editBar,
    grid));
  paint();

  return tiles.stop;
}
