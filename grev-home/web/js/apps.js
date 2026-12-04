// @ts-check
// GrevStore apps on the screen. An opened app covers Grev Home full screen; the Grev Home logo, swiping up
// from the bottom edge or a tap on the power button minimises it, and it stays on the side bar until it's closed.
import { api } from './api.js';
import { stop as stopRadio } from './player.js';
import { h, toast } from './ui.js';
import { state, go } from './main.js';
import { openAssistant } from './assistant.js';
import { openPanel } from './status-bar.js';
import { openSide, sideButtons } from './side-panel.js';

/**
 * @typedef {{ id: string, name: string, kind: 'browser' | 'web' | 'flatpak', icon: string, colour: string,
 *   category: string, size: string | null, summary: string, description: string,
 *   state: 'available' | 'installing' | 'installed' | 'removing' | 'failed', onHome: boolean, builtIn: boolean,
 *   message: string | null, isBrowser: boolean, isDefaultBrowser: boolean }} StoreApp
 * @typedef {{ state: 'idle' | 'running' | 'failed', app: string | null, message: string | null, request: string | null, next: string | null,
 *   open: { app: string, profile: string }[] | null }} AppSession
 * @typedef {{ apps: StoreApp[], home: string[], defaultBrowser: string, session: AppSession | null }} StoreData
 */

/** The app's own icon, or an emoji on its colour if there isn't one. @param {{ id: string, icon: string, colour: string }} app @param {boolean} [big] */
export function appIcon(app, big) {
  const el = h('span', { class: big ? 'app-icon big' : 'app-icon' }, h('img', { src: `/assets/apps/${app.id}.png`, alt: '', onError: () => {
    el.style.background = app.colour;
    el.replaceChildren(app.icon);
  } }));
  return el;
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
let watching = false;

/** The open apps someone may see: their own web apps, and the Flathub apps everyone shares. @param {StoreData} data @param {string} owner a member's id, or "family" */
export function openApps(data, owner) {
  const me = owner.toLowerCase();
  return ((data.session && data.session.open) || [])
    .map(({ app, profile }) => data.apps.find((a) => a.id === app && (profile === me || a.kind === 'flatpak')))
    .filter(/** @returns {a is StoreApp} */ (a) => !!a);
}

/** @type {() => void} */
let changed = () => {};
/** For the side bar: called when an app has opened, closed or been minimised. @param {() => void} callback */
export function onOpenApps(callback) { changed = callback; }

/** @param {StoreApp} app */
export async function closeApp(app) {
  try {
    const { request } = await api.closeApp(app.id);
    for (let i = 0; i < 20; i++) {
      await sleep(400);
      const session = await api.appSession();
      if (!session || session.request === request) break;
    }
  } catch (e) { toast(/** @type {Error} */ (e).message); }
  changed();
}

/** The app's bars have Grev Home's buttons too: they minimise the app, then this opens what they're for. */
async function watchApp() {
  if (watching) return;
  watching = true;
  /** @type {string | null} */
  let app = null;
  let next = '';
  for (let i = 0; app || i < 60; i++) {
    await sleep(250);
    /** @type {AppSession | null} */
    const session = await api.appSession().catch(() => null);
    if (!session) continue; // the agent is busy or restarting
    if (session.state === 'running') app = session.app;
    if (app && (session.next || session.state !== 'running')) { next = session.next || ''; break; }
  }
  watching = false;
  changed();
  if (!next || state.screen === 'lock') return;
  if (next === 'ask') openAssistant();
  if (next === 'account') go('account');
  if (next === 'notifications') {
    const from = await api.store().then((/** @type {StoreData} */ data) => data.apps.find((a) => a.id === app)).catch(() => null);
    openPanel(from ? { name: from.name, open: () => openApp(from) } : null);
  }
  if (next.startsWith('side:')) openSide(next.slice(5));
}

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
    h('div', { class: 'swipe-hint' }, h('span', { class: 'swipe-arrow' }, '↑'), h('span', null, 'To come back, tap the Grev Home logo at the top or swipe up from the bottom edge')));
  document.body.append(splash);
  try {
    const { request } = await api.openApp(app.id, state.member ? state.member.grevId : null, sideButtons(app));
    watchApp();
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
