// @ts-check
// GrevStore apps. Each open one is a page of Grev Home, with its window where the page would be (views/app.js). The others
// stay open behind it, on the side bar.
import { api } from './api.js';
import { stop as stopRadio } from './player.js';
import { h, toast } from './ui.js';
import { state, go, forgetPage, resetIdle } from './main.js';

/**
 * @typedef {{ id: string, name: string, kind: 'browser' | 'web' | 'flatpak', icon: string, colour: string,
 *   category: string, size: string | null, summary: string, description: string,
 *   state: 'available' | 'installing' | 'installed' | 'removing' | 'failed', onHome: boolean, builtIn: boolean,
 *   message: string | null, isBrowser: boolean, isDefaultBrowser: boolean }} StoreApp
 * @typedef {{ state: 'idle' | 'running' | 'failed', app: string | null, message: string | null, request: string | null,
 *   open: { app: string, profile: string, back: boolean, forward: boolean }[], swipes: number, idle: number }} AppSession
 * @typedef {{ apps: StoreApp[], home: string[], defaultBrowser: string, session: AppSession | null }} StoreData
 */

/** The app's icon on its colour. @param {{ icon: string, colour: string }} app @param {boolean} [big] */
export function appIcon(app, big) {
  return h('span', { class: big ? 'app-icon big' : 'app-icon', style: { background: app.colour } }, app.icon);
}

/**
 * The apps on the home screen, in the order they were added. The default browser isn't one of them: it is the
 * Internet tile. @param {StoreData} data @returns {StoreApp[]}
 */
export function homeApps(data) {
  return data.home
    .map((id) => data.apps.find((a) => a.id === id))
    .filter(/** @returns {a is StoreApp} */ (a) => !!a && a.onHome && a.id !== data.defaultBrowser && (a.state === 'installed' || a.state === 'installing'));
}

/** The default browser (Firefox until the family picks another). @param {StoreData} data */
export function defaultBrowser(data) {
  return data.apps.find((a) => a.id === data.defaultBrowser) || data.apps.find((a) => a.kind === 'browser') || null;
}

/** @type {StoreApp[]} */
let known = [];
/** The GrevStore's list. @returns {Promise<StoreData>} */
export async function loadStore() {
  const data = await api.store();
  known = data.apps;
  return data;
}

/** Windows that aren't from GrevStore. They close when Grev Home locks. @type {Record<string, { icon: string, name: string, colour: string }>} */
const OTHERS = {
  terminal: { icon: '⌨️', name: 'Terminal', colour: '#141e42' },
  'sign-in': { icon: '🔑', name: 'Sign in', colour: '#141e42' },
};
export const isOther = (/** @type {string} */ id) => Object.hasOwn(OTHERS, id);

/** What an app is called and looks like. @param {string} id */
export const appInfo = (id) => OTHERS[id] || known.find((a) => a.id === id) || { icon: '▫️', name: 'App', colour: '#141e42' };

/** @type {AppSession | null} */
let session = null;
/** @type {() => void} */
let changed = () => {};
/** @param {() => void} callback */
export function onOpenApps(callback) { changed = callback; }

/** The open apps whoever unlocked may see: their own web apps, and the Flathub apps everyone shares. */
export function openApps() {
  const me = state.member ? state.member.grevId.toLowerCase() : 'family';
  return (session ? session.open : []).filter((a) => a.profile === me || isOther(a.app) || known.some((k) => k.id === a.app && k.kind === 'flatpak'));
}

/** The app being opened, and the request the kiosk answers. */
let opening = { app: '', request: '' };
let watching = false;

/** While any app is open: keeps the side bar right, and sees swipes up and touches that only the app gets. */
export async function watchApps() {
  if (watching) return;
  watching = true;
  let swipes = -1;
  for (;;) {
    /** @type {AppSession | null} */
    const now = await api.appSession(swipes).catch(() => null);
    if (!now) {
      if (!session) break; // no apps here
      await new Promise((r) => setTimeout(r, 1000)); // the agent is restarting
      continue;
    }
    const before = session ? session.open : [];
    session = now;
    for (const { app } of before) if (!now.open.some((a) => a.app === app)) forgetPage('app', app);
    if (opening.request && now.request === opening.request) {
      if (now.message) { toast(now.message); forgetPage('app', opening.app); }
      opening.request = '';
    }
    if (JSON.stringify(before) !== JSON.stringify(now.open)) changed();
    if (state.screen === 'app') {
      if (swipes >= 0 && now.swipes > swipes) go('home');
      else if (now.idle < 1500) resetIdle();
    }
    swipes = now.swipes;
    if (!now.open.length && state.screen !== 'app') break;
  }
  watching = false;
}

/** Opens an app, or shows it again, signed in as whoever unlocked: web apps (YouTube, Netflix…) and Firefox keep each person's
 * sign-ins apart, and "Family" has its own shared ones. Flathub apps share one set for everyone.
 * @param {{ id: string }} app */
export function openApp(app) { go('app', app.id); }

/** Asks the kiosk for an app that's on the screen now. @param {string} id */
export async function startApp(id) {
  if (!openApps().some((a) => a.app === id)) stopRadio(); // the app has the speakers now
  try {
    opening = { app: id, request: (await api.openApp(id, state.member ? state.member.grevId : null)).request };
    watchApps();
  } catch (e) {
    toast(/** @type {Error} */ (e).message);
    forgetPage('app', id);
  }
}

/** @param {string} id */
export function closeApp(id) {
  api.closeApp(id).catch(() => {});
  forgetPage('app', id);
}

/** Nobody else should find these when they unlock. */
export function closeOthers() {
  for (const { app } of session ? session.open : []) if (isOther(app)) api.closeApp(app).catch(() => {});
}
