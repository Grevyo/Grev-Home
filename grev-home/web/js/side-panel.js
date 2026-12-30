// @ts-check
// The side bar, down the left of every screen after unlocking. Home, Settings and Lock are always on it, and Admin for admins. Each family
// member (or the family) chooses the rest: the categories, and any feature or app.
import { api } from './api.js';
import { h, dontTap, toast } from './ui.js';
import { state, go, lock } from './main.js';
import { FEATURES, arrange } from './features.js';
import { inApp, tell } from './in-app.js';
import { appIcon, closeApp, homeApps, onOpenApps, openApp, openApps } from './apps.js';

/**
 * The categories, and the tiles on each one's page until someone changes it (views/home.js). GrevStore apps go in "apps".
 * @type {{ id: string, icon: string, name: string, tiles: string[] }[]}
 */
export const CATEGORIES = [
  { id: 'plans', icon: '📌', name: 'Plans', tiles: ['agenda', 'week', 'today', 'week-ahead', 'news', 'calendar', 'reminders', 'alarms', 'school', 'bags', 'weather-page'] },
  { id: 'kitchen', icon: '🍽️', name: 'Kitchen', tiles: ['dinner', 'tomorrow', 'lists', 'stock', 'recipes', 'timers', 'videos'] },
  { id: 'family', icon: '👪', name: 'Family', tiles: ['notes', 'whiteboard', 'voice', 'feelings', 'chores', 'routines', 'rewards', 'money', 'votes', 'wishes', 'contacts', 'medicines'] },
  { id: 'house', icon: '💡', name: 'House', tiles: ['smarthome', 'dots', 'bins', 'emergency', 'parcels', 'plants', 'info', 'bills', 'guests', 'lock-screen', 'files'] },
  { id: 'apps', icon: '🎬', name: 'Apps', tiles: ['browser', 'photos', 'tv', 'radio', 'store'] },
];
const STANDARD = ['calendar', ...CATEGORIES.map((c) => `page:${c.id}`)];

/** The features whose screens aren't called the same. @type {Record<string, string>} */
const SCREENS = { week: 'week-ahead', weather: 'weather-page', meals: 'dinner', kitchen: 'timers', 'records/note': 'notes', 'records/countdown': 'week', 'records/reward': 'rewards', 'records/wish': 'wishes', 'records/reminder': 'reminders',
  'records/alarm': 'alarms', 'records/bag': 'bags', 'records/contact': 'contacts', 'records/medication': 'medicines', 'records/bin': 'bins', 'records/parcel': 'parcels', 'records/plant': 'plants', 'records/info': 'info', 'records/bill': 'bills' };

/** The button to light for a screen: its own if it's on the side bar, or its category's. @param {string} screen @param {string} part @returns {string} */
export function sideOf(screen, part) {
  if (screen === 'category') return `page:${part}`;
  const id = screen === 'organiser' ? part.split(':')[0] || 'lists' : SCREENS[screen === 'records' ? `records/${part}` : screen] || screen;
  if (shown.includes(id)) return id;
  const category = CATEGORIES.find((c) => c.tiles.includes(id));
  return category ? `page:${category.id}` : id === 'hub' ? 'page:family' : id;
}

/** @typedef {{ icon: string, name: string, open: () => void, app?: import('./apps.js').StoreApp }} Item */
/** @param {Item} item */
const iconOf = (item) => (item.app ? appIcon(item.app) : item.icon);
/** GrevStore apps, once their list has loaded. @type {Record<string, Item>} */
let apps = {};
/** Open apps, at the bottom like a taskbar. @type {import('./apps.js').StoreApp[]} */
let open = [];
let shown = STANDARD;
/** Whose side bar this is. */
let owner = '';
const panel = h('nav', { class: 'side-panel', 'aria-label': 'Grev Home' });

/** @returns {Record<string, Item>} */
const items = () => ({
  ...Object.fromEntries(CATEGORIES.map((c) => [`page:${c.id}`, { icon: c.icon, name: c.name, open: () => go('category', c.id) }])),
  ...FEATURES,
  ...apps,
});

/** The whole side bar, for the app that's opening, or a page that isn't one. @param {import('./apps.js').StoreApp | null} [opening] */
export function sideButtons(opening = null) {
  const all = items();
  const button = (/** @type {string} */ id, /** @type {{ icon: string, name: string }} */ { icon, name }, active = false) => ({ id, icon, name, active });
  return [button('home', { icon: '🏡', name: 'Home' }),
    ...shown.filter((id) => Object.hasOwn(all, id)).map((id) => button(id, all[id])),
    ...(opening ? [opening, ...open.filter((a) => a.id !== opening.id)] : open).map((a) => button(`open:${a.id}`, a, a === opening)),
    ...(state.member && state.member.isAdmin ? [button('admin', { icon: '🛡️', name: 'Admin' })] : []),
    button('settings', { icon: '⚙️', name: 'Settings' }), button('lock', { icon: '🔒', name: 'Lock' })];
}

/** A button on an app's side bar was tapped. @param {string} id */
export async function openSide(id) {
  if (id === 'lock') { lock(); return; }
  if (id.startsWith('open:')) {
    // Not from the open apps here, which may not have the one that was just opened yet
    const data = await api.store().catch(() => null);
    const app = data && data.apps.find((/** @type {import('./apps.js').StoreApp} */ a) => `open:${a.id}` === id);
    if (app && state.screen !== 'lock') openApp(app);
    return;
  }
  const item = id === 'home' || id === 'settings' || id === 'admin' ? { open: () => go(id) } : items()[id];
  if (!item) return;
  item.open();
  if (id !== 'browser' && !id.startsWith('app:')) { state.side = id; paint(); }
}

/** An open app: tap to go back to it, or hold to close it. @param {import('./apps.js').StoreApp} app */
function openAppButton(app) {
  let timer = 0;
  const button = h('button', { 'aria-label': `${app.name}. Hold to close.`, class: state.side === `open:${app.id}` ? 'active' : '', onClick: () => {
    if (!inApp) openApp(app); else if (state.side !== `open:${app.id}`) tell(`side:open:${app.id}`);
  } }, appIcon(app));
  const stop = () => { clearTimeout(timer); button.classList.remove('holding'); };
  button.addEventListener('pointerdown', () => {
    button.classList.add('holding');
    timer = window.setTimeout(() => { stop(); dontTap(); open = open.filter((a) => a !== app); paint(); closeApp(app); toast(`${app.name} closed`); }, 1200);
  });
  button.addEventListener('pointerup', stop);
  button.addEventListener('pointerleave', stop);
  button.addEventListener('pointercancel', stop);
  button.addEventListener('contextmenu', (e) => e.preventDefault());
  return button;
}

function paint() {
  /** @param {string} id @param {Item} item */
  const button = (id, item) => h('button', { class: id === state.side ? 'active' : '', 'aria-current': id === state.side ? 'page' : null, onClick: () => {
    if (inApp) { tell(`side:${id}`); return; }
    item.open();
    if (id !== 'browser' && !id.startsWith('app:')) { state.side = id; paint(); } // apps open over the screen that's there
  } }, h('span', { class: 'icon' }, iconOf(item)), h('span', { class: 'name' }, item.name));
  const all = items();
  const scrolled = panel.firstElementChild?.scrollTop || 0;
  panel.replaceChildren(h('div', { class: 'side-list' },
    button('home', { icon: '🏡', name: 'Home', open: () => go('home') }),
    ...shown.filter((id) => Object.hasOwn(all, id)).map((id) => button(id, all[id]))),
    ...(open.length ? [h('hr'), h('div', { class: 'side-list open-apps' }, ...open.map(openAppButton))] : []),
    h('span', { class: 'spacer' }),
    state.member && state.member.isAdmin ? button('admin', { icon: '🛡️', name: 'Admin', open: () => go('admin') }) : '',
    button('settings', { icon: '⚙️', name: 'Settings', open: () => go('settings') }),
    button('lock', { icon: '🔒', name: 'Lock', open: lock }));
  /** @type {Element} */ (panel.firstElementChild).scrollTop = scrolled;
  // A finger that moves a little while holding an icon would scroll them instead.
  const apps = panel.querySelector('.open-apps');
  if (apps) apps.classList.toggle('still', apps.scrollHeight <= apps.clientHeight);
}

/** Fetches the open apps again: an app opened while another was on the screen may not be on the side bar yet. */
export function reloadSide() { return load().catch(() => {}); }

async function load() {
  const whose = owner;
  const { layout } = await api.layout('side', whose);
  if (whose !== owner) return;
  shown = arrange(layout, STANDARD);
  paint();
  const data = await api.store();
  if (whose !== owner) return;
  open = openApps(data, whose); // not whoever is unlocked: this also runs just after locking
  apps = Object.fromEntries(homeApps(data).map((app) => [`app:${app.id}`, { app, icon: app.icon, name: app.name, open: () => openApp(app) }]));
  paint();
}

export function sidePanel() {
  const now = state.member ? state.member.grevId : 'family';
  onOpenApps(() => { load().catch(() => {}); });
  if (owner !== now) { owner = now; shown = STANDARD; open = []; load().catch(() => {}); }
  paint();
  return panel;
}

/** Choose what's on the side bar, and the order. */
export async function editSidePanel() {
  const screen = state.screen;
  await load().catch(() => {}); // with any app added since
  if (state.screen !== screen) return;
  const all = items();
  let on = shown.filter((id) => Object.hasOwn(all, id));
  const layer = h('div', { class: 'assistant-layer centre' });
  const list = h('div', { class: 'side-edit' });
  const draw = () => {
    /** @param {number} from @param {number} to */
    const move = (from, to) => () => { on.splice(to, 0, ...on.splice(from, 1)); draw(); };
    list.replaceChildren(
      h('div', null, ...on.map((id, i) => h('div', { class: 'list-item' }, h('span', null, iconOf(all[id])), h('span', { style: { flex: '1' } }, all[id].name),
        h('button', { class: 'round', disabled: i === 0, 'aria-label': `${all[id].name} up`, onClick: move(i, i - 1) }, '↑'),
        h('button', { class: 'round', disabled: i === on.length - 1, 'aria-label': `${all[id].name} down`, onClick: move(i, i + 1) }, '↓'),
        h('button', { class: 'round', 'aria-label': `Remove ${all[id].name}`, onClick: () => { on = on.filter((x) => x !== id); draw(); } }, '✕')))),
      h('div', { class: 'choices' }, ...Object.keys(all).filter((id) => !on.includes(id)).map((id) =>
        h('button', { class: 'choice', onClick: () => { on.push(id); draw(); } }, '＋', h('span', null, iconOf(all[id])), all[id].name))));
  };
  draw();
  /** @param {() => Promise<any>} change */
  const finish = async (change) => {
    try { await change(); await load(); layer.remove(); } catch (e) { toast(/** @type {Error} */ (e).message); }
  };
  layer.append(h('div', { class: 'sheet meal-sheet' },
    h('h2', null, 'Side bar'),
    h('p', { class: 'muted' }, `${state.member ? `This is ${state.member.name}’s.` : 'This is the family’s. Unlock as yourself to make your own.'} Home, Settings and Lock always stay.`),
    list,
    h('div', { class: 'row actions' },
      h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'),
      h('button', { class: 'ghost', onClick: () => finish(() => api.resetLayout('side', owner)) }, '↺ Reset'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onClick: () => finish(() => api.saveLayout('side', owner, on, STANDARD.filter((id) => !on.includes(id)))) }, 'Save'))));
  document.body.append(layer);
}
