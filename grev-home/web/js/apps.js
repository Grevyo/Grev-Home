// @ts-check
// GrevStore apps on the screen. An opened app covers Grev Home full screen; the Grev Home logo, swiping up
// from the bottom edge or a tap on the power button minimises it, and it stays on the side bar until it's closed.
import { api } from './api.js';
import { stop as stopRadio } from './player.js';
import { stopMedia } from './media-controls.js';
import { h, toast } from './ui.js';
import { shareNotifications } from './notifications.js';
import { state, go } from './main.js';
import { openAssistant } from './assistant.js';
import { openSide, sideButtons, reloadSide } from './side-panel.js';

/**
 * @typedef {{ id: string, name: string, kind: 'browser' | 'web' | 'flatpak', icon: string, colour: string,
 *   category: string, size: string | null, summary: string, description: string,
 *   state: 'available' | 'installing' | 'installed' | 'removing' | 'failed', onHome: boolean, builtIn: boolean,
 *   message: string | null, isBrowser: boolean, isDefaultBrowser: boolean, flatpak: string | null, own: boolean }} StoreApp
 * @typedef {{ state: 'idle' | 'running' | 'failed', app: string | null, message: string | null, request: string | null, next: string | null,
 *   open: { app: string, profile: string }[] | null }} AppSession
 * @typedef {{ apps: StoreApp[], home: string[], defaultBrowser: string, session: AppSession | null }} StoreData
 */

/** The Flathub apps whose icons come with Grev Home. */
const ICONS = ['brave', 'chrome', 'chromium', 'discord', 'freetube', 'gcompris', 'librewolf', 'tuxpaint'];

/** The app's own icon, or an emoji on its colour if there isn't one. @param {StoreApp} app @param {boolean} [big] */
export function appIcon(app, big) {
  const src = app.flatpak && !ICONS.includes(app.id) ? `https://dl.flathub.org/repo/appstream/x86_64/icons/128x128/${app.flatpak}.png` : `/assets/apps/${app.id}.png`;
  const el = h('span', { class: big ? 'app-icon big' : 'app-icon' }, h('img', { src, alt: '', onError: () => {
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
    .map(({ app, profile }) => data.apps.find((a) => a.id === app && (profile === me || (a.kind === 'flatpak' && !a.own))))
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
  for (let i = 0; app || i < 30; i++) {
    await sleep(500);
    /** @type {AppSession | null} */
    const session = await api.appSession().catch(() => null);
    if (!session) continue; // the agent is busy or restarting
    if (session.state === 'running') app = session.app;
    document.documentElement.classList.toggle('still', !!app && session.state === 'running'); // Grev Home is behind it
    if (app && (session.next || session.state !== 'running')) { next = session.next || ''; break; }
  }
  watching = false;
  document.documentElement.classList.remove('still');
  changed();
  if (!next || state.screen === 'lock') return;
  if (next === 'ask') openAssistant();
  if (next === 'account') go('account');
  if (next === 'search') go('search', 'new');
  if (next.startsWith('side:')) openSide(next.slice(5));
}

/**
 * Opens an app full screen, signed in as whoever unlocked: web apps (YouTube, Facebook, Netflix…) and Firefox keep
 * each person's sign-ins apart, and "Family" has its own shared ones. Most Flathub apps share one set for everyone.
 * @param {StoreApp} app @param {string} [link] a page on the app's own site to open it at
 * @param {boolean} [asked] asked for by name, so a web app needn't be on the home screen
 * @returns {Promise<boolean>} whether it opened
 */
export function openApp(app, link, asked = false) {
  return launch(() => api.openApp(app.id, state.member ? state.member.grevId : null, sideButtons(app), link, asked));
}

/** Opens the article or video behind a story in this person's news. It closes when they leave it. @param {{ edition: string, page: number, story: number, source: number }} which */
export function openArticle(which) {
  return launch(() => api.openNews({ ...which, side: sideButtons() }));
}

/** @param {() => Promise<{ request: string }>} ask @returns {Promise<boolean>} whether it opened */
async function launch(ask) {
  if (opening) return false;
  opening = true;
  let opened = false;
  stopRadio(); // the app has the speakers now
  shareNotifications();
  try {
    await reloadSide(); // so the app's side bar has every open app, even one opened while another was on the screen
    const { request } = await ask();
    watchApp();
    // The kiosk's launcher answers within a second or two.
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      /** @type {AppSession | null} */
      const session = await api.appSession().catch(() => null);
      if (!session || session.request !== request) continue;
      if (session.message) toast(session.message);
      else opened = true;
      break;
    }
  } catch (e) {
    toast(/** @type {Error} */ (e).message);
  } finally {
    opening = false;
  }
  return opened;
}

/** The YouTube apps, for songs and videos asked for by voice. */
const YOUTUBE = {
  music: { app: /** @type {StoreApp} */ (/** @type {unknown} */ ({ id: 'youtube-music', icon: '🎶', name: 'YouTube Music' })), page: 'https://music.youtube.com/watch?v=' },
  youtube: { app: /** @type {StoreApp} */ (/** @type {unknown} */ ({ id: 'youtube', icon: '▶️', name: 'YouTube' })), page: 'https://www.youtube.com/watch?v=' },
};

/** Looks for a video in the YouTube app. @param {string} words */
export function searchYouTube(words) {
  stopMedia();
  const plain = words.replace(/[^\p{L}\p{N} -]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return openApp(YOUTUBE.youtube.app, `https://www.youtube.com/results?search_query=${encodeURIComponent(plain)}`);
}

/**
 * Plays a song found on YouTube Music ("ytm:ID,ID…") or a video found on YouTube ("yt:ID,ID…"), full screen in the
 * YouTube Music or YouTube app. Where that can't open, it plays in the video player instead, trying each one in turn.
 * @param {'music' | 'youtube'} which @param {string} part
 */
export async function playOnYouTube(which, part) {
  const ids = part.slice(part.indexOf(':') + 1).split(',').filter((id) => /^[\w-]{11}$/.test(id));
  if (!ids.length) return;
  stopMedia(); // it has the speakers now
  const { app, page } = YOUTUBE[which];
  if (await openApp(app, page + ids[0])) return;
  go('videos', `yt:${ids.join(',')}`);
}

/** Opens a GrevStore app the AI was asked for, by its id. @param {string} id */
export async function openAppById(id) {
  try {
    const data = /** @type {StoreData} */ (await api.store());
    const app = data.apps.find((a) => a.id === id);
    for (let i = 0; opening && i < 100; i++) await sleep(100); // several asked for at once: one after another
    if (app) await openApp(app, undefined, true);
    else toast('That app isn’t in GrevStore.');
  } catch (e) { toast(/** @type {Error} */ (e).message); }
}
