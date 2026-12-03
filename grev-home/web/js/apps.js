// @ts-check
// GrevStore apps on the screen. An opened app covers Grev Home full screen; swiping up from the bottom edge (or
// a tap on the power button) closes it, and Grev Home is there again.
import { api } from './api.js';
import { stop as stopRadio } from './player.js';
import { h, toast } from './ui.js';
import { state } from './main.js';

/**
 * @typedef {{ id: string, name: string, kind: 'browser' | 'web' | 'flatpak', icon: string, colour: string,
 *   category: string, size: string | null, summary: string, description: string,
 *   state: 'available' | 'installing' | 'installed' | 'removing' | 'failed', onHome: boolean, builtIn: boolean,
 *   message: string | null, isBrowser: boolean, isDefaultBrowser: boolean }} StoreApp
 * @typedef {{ state: 'idle' | 'running' | 'failed', app: string | null, message: string | null, request: string | null }} AppSession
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

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
let opening = false;

/**
 * Opens an app full screen, signed in as whoever unlocked: web apps (YouTube, Facebook, Netflix…) and Firefox keep
 * each person's sign-ins apart, and "Family" has its own shared ones. Flathub apps share one set for everyone.
 * While it starts, Grev Home shows how to come back.
 * @param {StoreApp} app
 */
export async function openApp(app) {
  if (opening) return;
  opening = true;
  stopRadio(); // the app has the speakers now
  const splash = h('div', { class: 'app-splash' },
    appIcon(app, true),
    h('h1', null, `Opening ${app.name}…`),
    app.kind !== 'flatpak' ? h('p', { class: 'app-splash-who' }, state.member ? `Signed in as ${state.member.name}` : 'Family sign-ins') : '',
    h('div', { class: 'swipe-hint' }, h('span', { class: 'swipe-arrow' }, '↑'), h('span', null, 'To come back, tap Grev Home at the top or swipe up from the bottom edge')));
  document.body.append(splash);
  try {
    const { request } = await api.openApp(app.id, state.member ? state.member.grevId : null);
    // The kiosk's launcher answers within a second or two; the window takes a little longer to appear.
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      /** @type {AppSession | null} */
      const session = await api.appSession().catch(() => null);
      if (!session || session.request !== request) continue;
      if (session.message) toast(session.message);
      else if (session.state === 'running') await sleep(3000); // keep the hint up while the app's window appears
      break;
    }
  } catch (e) {
    toast(/** @type {Error} */ (e).message);
  } finally {
    splash.remove();
    opening = false;
  }
}
