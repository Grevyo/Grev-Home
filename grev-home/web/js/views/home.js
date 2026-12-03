// @ts-check
// Front page: a grid of tiles. Apps added from GrevStore get a tile each, next to the GrevStore tile.
// "Edit" lets each family member (or the family as a whole) drag tiles into their own order and hide the ones they
// don't use.
import { api } from '../api.js';
import { h, avatar, toast } from '../ui.js';
import { state, go, lock } from '../main.js';
import { clockTile, dateTile, weatherTile, launchTile, agendaTile, choresTile, dinnerTile, notesTile, weekTile } from '../tiles.js';
import { openRecords } from './family.js';
import { organiserScreen } from './organiser.js';
import { appIcon, homeApps, openApp, defaultBrowser } from '../apps.js';
import { openAssistant } from '../assistant.js';

/** A home screen tile for a GrevStore app. @param {import('../apps.js').StoreApp} app */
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

/** @param {HTMLElement} root */
export function renderHome(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const who = state.member;
  const owner = who ? who.grevId : 'family';
  /** @type {(() => void)[]} */
  const stops = [];
  /** @param {{ el: HTMLElement, stop?: () => void }} tile */
  const add = (tile) => { if (tile.stop) stops.push(tile.stop); return tile.el; };

  const internet = browserTile();
  // Every built-in tile, by id, in the built-in order.
  /** @type {[string, () => HTMLElement][]} */
  const builtIn = [
    ['clock', () => add(clockTile(status.timeFormat))],
    ['weather', () => add(weatherTile(() => go('weather')))],
    ['agenda', () => add(agendaTile(status.members, status.timeFormat, () => go('calendar')))],
    ['date', () => add(dateTile())],
    ['today', () => add(launchTile('☀️', 'Today', 'The day at a glance', () => go('today')))],
    ['calendar', () => add(launchTile('📅', 'Calendar', 'Family calendar', () => go('calendar')))],
    ['browser', () => internet.el],
    ['settings', () => add(launchTile('⚙️', 'Settings', 'Wi-Fi, brightness, family', () => go('settings')))],
    ['chores', () => add(choresTile(status.members, () => organiserScreen('chores')))],
    ['dinner', () => add(dinnerTile(() => organiserScreen('meals')))],
    ['notes', () => add(notesTile(() => openRecords('note')))],
    ['week', () => add(weekTile(() => openRecords('countdown')))],
    ['routines', () => add(launchTile('🌅', 'Routines', 'Morning and bedtime, step by step', () => go('routines')))],
    ['money', () => add(launchTile('🐷', 'Pocket money', 'Pocket money and saving up', () => go('money')))],
    ['school', () => add(launchTile('📚', 'School', 'Homework, lunches and holidays', () => go('school')))],
    ['votes', () => add(launchTile('🗳️', 'Family votes', "What's for tea? Film night?", () => go('votes')))],
    ['guests', () => add(launchTile('👋', 'Guests', 'Guest Wi-Fi and notes for the babysitter', () => go('guests')))],
    ['hub', () => add(launchTile('🏡', 'Family hub', 'Notes, contacts, rewards', () => go('hub')))],
    ['lists', () => add(launchTile('🛒', 'Lists', 'Shopping and to-dos', () => organiserScreen('lists')))],
    ['timers', () => add(launchTile('⏲️', 'Timers', 'Cooking, teeth, screen time', () => go('kitchen')))],
    ['stock', () => add(launchTile('🏠', 'Home supplies', 'Food, toilet roll, nappies and more', () => go('stock')))],
    ['videos', () => add(launchTile('▶️', 'YouTube Kitchen', 'Cooking videos, with timers', () => go('videos')))],
    ['photos', () => add(launchTile('🖼️', 'Photos', 'Family photos and videos', () => go('photos')))],
    ['radio', () => add(launchTile('📻', 'Radio', 'Internet radio stations', () => go('radio')))],
    ['store', () => add(launchTile('🛍️', 'GrevStore', 'Add apps like Netflix', () => go('store')))],
    ['smarthome', () => add(launchTile('💡', 'Smart home', 'Lights, heating, plugs', () => go('smarthome')))],
    ['files', () => add(launchTile('🗂️', 'Files', 'For admins: USB sticks and files', () => go('files')))],
  ];
  // Settings can't be hidden (it is how you get back to everything).
  const KEEP = new Set(['settings']);

  /** @type {Map<string, HTMLElement>} */
  const tiles = new Map(builtIn.map(([id, make]) => {
    const el = make();
    el.dataset.tile = id;
    return [id, el];
  }));
  /** @type {{ order: string[], hidden: string[] }} */
  let layout = { order: [], hidden: [] };
  let editing = false;
  const grid = h('div', { class: 'tiles' });

  /** Tile ids in the order to show them: the saved order first, then anything new in its built-in place. */
  function orderedIds() {
    const all = [...tiles.keys()];
    const known = layout.order.filter((id) => tiles.has(id));
    for (const id of all) {
      if (known.includes(id)) continue;
      // New tiles (a new app, or a tile added in an update) go after the tile before them in the built-in order.
      const before = all.slice(0, all.indexOf(id)).reverse().find((x) => known.includes(x));
      known.splice(before ? known.indexOf(before) + 1 : 0, 0, id);
    }
    return known;
  }

  function paint() {
    const ids = orderedIds();
    const hidden = new Set(layout.hidden.filter((id) => !KEEP.has(id)));
    grid.classList.toggle('editing', editing);
    grid.replaceChildren(...ids.filter((id) => editing || !hidden.has(id)).map((id) => {
      const el = /** @type {HTMLElement} */ (tiles.get(id));
      el.classList.toggle('tile-hidden', hidden.has(id));
      el.querySelector('.tile-edit')?.remove();
      if (editing && !KEEP.has(id)) {
        el.append(h('span', { class: 'tile-edit', onPointerdown: (/** @type {Event} */ e) => e.stopPropagation(), onClick: (/** @type {Event} */ e) => {
          e.stopPropagation();
          layout.hidden = hidden.has(id) ? layout.hidden.filter((x) => x !== id) : [...layout.hidden, id];
          paint();
        } }, hidden.has(id) ? '👁 Show' : '✕ Hide'));
      }
      return el;
    }));
  }

  // Apps added from GrevStore go just before the GrevStore tile (unless moved).
  api.store().then((data) => {
    internet.set(defaultBrowser(data));
    const apps = homeApps(data);
    const all = [...tiles.entries()];
    const at = all.findIndex(([id]) => id === 'store');
    const appEntries = apps.map((app) => { const el = appTile(app); el.dataset.tile = `app:${app.id}`; return /** @type {[string, HTMLElement]} */ ([`app:${app.id}`, el]); });
    all.splice(at, 0, ...appEntries);
    tiles.clear();
    all.forEach(([id, el]) => tiles.set(id, el));
    if (grid.isConnected) paint();
  }).catch(() => {});

  api.homeLayout(owner).then((r) => { layout = { order: r.layout.order || [], hidden: r.layout.hidden || [] }; if (grid.isConnected) paint(); }).catch(() => {});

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
    if (drag.moved) layout.order = [...grid.querySelectorAll('[data-tile]')].map((el) => /** @type {HTMLElement} */ (el).dataset.tile || '');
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
        if (!layout.order.length) layout.order = orderedIds();
        await api.saveHomeLayout(owner, layout);
        toast(who ? `Saved your home screen, ${who.name}` : 'Saved the family home screen');
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    }
    editing = on;
    editButton.textContent = on ? '✓ Done' : '✏️ Edit';
    editButton.className = on ? 'primary' : '';
    editBar.replaceChildren(...(on ? [
      h('span', { class: 'muted' }, `Hold and drag tiles to move them. ${who ? `This is ${who.name}'s home screen.` : 'This is the family home screen (unlock as someone to make your own).'}`),
      h('button', { class: 'ghost', onClick: async () => {
        await api.resetHomeLayout(owner).catch(() => {});
        const r = await api.homeLayout(owner).catch(() => null);
        layout = r ? { order: r.layout.order || [], hidden: r.layout.hidden || [] } : { order: [], hidden: [] };
        if (owner === 'family') layout = { order: [], hidden: [] };
        paint(); toast('Back to the standard layout');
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
      h('button', { class: 'ask-grev', onClick: openAssistant }, '✨ Ask Grev'),
      h('button', { onClick: lock }, '🔒 Lock')),
    editBar,
    grid));
  paint();

  return () => stops.forEach((stop) => stop());
}
