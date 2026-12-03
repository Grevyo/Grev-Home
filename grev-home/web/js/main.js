// @ts-check
// Grev Home app entry: loads state from the GrevOS Agent and switches between screens.
import { api, setMemberSession } from './api.js';
import { closeOverlay, h, setDateFormat } from './ui.js';
import { applyAppearance } from './appearance.js';
import { renderSetup } from './views/setup.js';
import { renderLock } from './views/lock.js';
import { renderHome, renderCategory } from './views/home.js';
import { sidePanel } from './side-panel.js';
import { statusBar, startStatusBar } from './status-bar.js';
import { forgetPrivateNotifications } from './notifications.js';
import { renderSettings } from './views/settings.js';
import { renderCalendar } from './views/calendar.js';
import { renderOrganiser } from './views/organiser.js';
import { renderKitchen, activeTimers } from './views/kitchen.js';
import { renderVideos, videoPlaying } from './views/videos.js';
import { renderInstaller } from './views/installer.js';
import { renderStore } from './views/store.js';
import { renderStock } from './views/stock.js';
import { renderRecords, renderHub } from './views/family.js';
import { renderSmartHome } from './views/smarthome.js';
import { renderWeather } from './views/weather.js';
import { renderRadio } from './views/radio.js';
import { renderEmergency } from './views/family.js';
import { renderFiles } from './views/files.js';
import { renderPhotos } from './views/photos.js';
import { renderRoutines } from './views/routines.js';
import { renderToday } from './views/today.js';
import { renderMoney } from './views/money.js';
import { renderVotes } from './views/votes.js';
import { renderGuests } from './views/guests.js';
import { renderSchool } from './views/school.js';
import { renderAccount } from './views/account.js';
import { renderApp, hideApps } from './views/app.js';
import { watchApps } from './apps.js';
import { setRadioOpener } from './player.js';
import { startReminders } from './reminders.js';


/**
 * Shared app state.
 * @typedef {{ grevId: string, name: string, colour: string, hasPin: boolean, isAdmin: boolean, birthday?: string | null,
 *   pinKind: string | null, autoLock: number, role: 'admin' | 'adult' | 'child', work: import('./views/work.js').Work | null }} Member
 * @typedef {{ installer?: boolean, setupComplete: boolean, household: string | null, members: Member[], location: any, timeFormat: string, dateFormat: string, familyAutoLock: number, aiButton: string,
 *   appearance?: import('./appearance.js').Appearance }} Status
 */
export const state = {
  /** @type {Status | null} */
  status: null,
  /** @type {Member | null} the member who unlocked, or null for family mode */
  member: null,
  /** @type {string} */
  screen: 'loading',
  /** Which part of the screen: the category page, Settings' section, the organiser's tab or the kind of record. */
  part: '',
  /** The button lit on the side bar. */
  side: 'home',
};

/** @type {(() => void) | null} */
let cleanup = null;

export async function refreshStatus() {
  state.status = await api.status();
  applyAppearance(state.status && state.status.appearance);
  if (state.status) setDateFormat(state.status.dateFormat);
  return state.status;
}

/** Screens that fill the display, with no side bar or top bar. */
const FULL = ['installer', 'setup', 'lock'];

/** Where everyone has been since unlocking, for ← and → on the top bar. @type {{ screen: any, part: string, side: string }[]} */
let visited = [];
let at = -1;
/** @type {((step: -1 | 1) => boolean) | null} */
let within = null;

/** For a screen with something open on it: ← closes that first. @param {() => boolean} close whether there was anything to close */
export function onBack(close) { within = (step) => step < 0 && close(); }

/** For a screen with its own pages: ← and → go through those first. @param {(step: -1 | 1) => boolean} move whether there was one */
export function onTravel(move) { within = move; }

/** Whether ← or → has somewhere to go. @param {-1 | 1} step */
export const canTravel = (step) => !!visited[at + step];

/** ← and → on the top bar. @param {-1 | 1} step */
export function travel(step) {
  if (within && within(step)) return;
  if (!canTravel(step)) return;
  const { screen, part, side } = state;
  visited[at] = { screen, part, side };
  at += step;
  show(visited[at]);
}

/** Something closed, so ← and → don't go there any more. If it was on the screen, what was there before it is. @param {string} screen @param {string} part */
export function forgetPage(screen, part) {
  /** @type {typeof visited} */
  const kept = [];
  let now = 0;
  visited.forEach((page, i) => {
    const last = kept[kept.length - 1];
    if (!(page.screen === screen && page.part === part) && !(last && last.screen === page.screen && last.part === page.part)) kept.push(page);
    if (i === at) now = Math.max(0, kept.length - 1);
  });
  if (!kept.length) return;
  visited = kept;
  at = now;
  if (state.screen === screen && state.part === part) show(visited[at]);
}

/** Shows a screen, or one part of it.
 * @param {'category' | 'installer' | 'setup' | 'lock' | 'home' | 'settings' | 'calendar' | 'organiser' | 'kitchen' | 'videos' | 'store' | 'stock' | 'hub' | 'records' | 'smarthome' | 'weather' | 'radio' | 'emergency' | 'files' | 'photos' | 'routines' | 'today' | 'money' | 'votes' | 'guests' | 'school' | 'account' | 'app'} screen @param {string} [part] */
export function go(screen, part = '') {
  const from = { screen: state.screen, part: state.part, side: state.side };
  const to = { screen, part, side: screen === 'category' ? `page:${part}` : screen === 'app' ? `open:${part}` : screen === 'home' || screen === 'settings' ? screen : state.side };
  if (FULL.includes(screen)) {
    visited = [];
    at = -1;
  } else if (at < 0 || from.screen !== screen || from.part !== part) {
    if (at >= 0) visited[at] = from;
    visited = [...visited.slice(0, ++at), to];
  }
  show(to);
}

/** @param {{ screen: any, part: string, side: string }} to */
function show(to) {
  const { screen } = to;
  if (cleanup) { cleanup(); cleanup = null; }
  within = null;
  closeOverlay();
  // Sheets and the photo viewer belong to the screen that opened them (and must never stay over the lock screen).
  document.querySelectorAll('body > .assistant-layer, body > .viewer').forEach((el) => el.remove());
  Object.assign(state, to);
  const root = /** @type {HTMLElement} */ (document.getElementById('app'));
  const full = FULL.includes(screen);
  const stage = full ? root : h('main', { class: 'stage' });
  root.classList.toggle('with-panel', !full);
  root.replaceChildren(...(full ? [] : [sidePanel(), h('div', { class: 'page' }, statusBar(), stage)]));
  const views = { installer: renderInstaller, setup: renderSetup, lock: renderLock, home: renderHome, category: renderCategory, settings: renderSettings, calendar: renderCalendar, organiser: renderOrganiser, kitchen: renderKitchen, videos: renderVideos, store: renderStore, stock: renderStock, hub: renderHub, records: renderRecords, smarthome: renderSmartHome, weather: renderWeather, radio: renderRadio, emergency: renderEmergency, files: renderFiles, photos: renderPhotos, routines: renderRoutines, today: renderToday, money: renderMoney, votes: renderVotes, guests: renderGuests, school: renderSchool, account: renderAccount, app: renderApp };
  cleanup = /** @type {any} */ (views)[screen](stage) || null;
}

/** @param {Member | null} member @param {string} [session] from unlocking, for their private things */
export function unlockAs(member, session) {
  state.member = member;
  setMemberSession(session || '');
  resetIdle();
  hideApps();
  go('home');
}

export function lock() {
  if (state.member) api.lockMember().catch(() => {});
  state.member = null;
  setMemberSession('');
  document.querySelectorAll('.reminder.private').forEach((el) => el.remove());
  forgetPrivateNotifications();
  go('lock');
  hideApps(true);
}

// Return to the lock screen after a while without touches: as long as whoever unlocked has chosen.
let idleTimer = 0;
let touched = Date.now();
const lockAfter = () => (state.member ? state.member.autoLock : state.status ? state.status.familyAutoLock : 2) * 60 * 1000;
export function resetIdle() {
  clearTimeout(idleTimer);
  touched = Date.now();
  idleTimer = setTimeout(lockIdle, lockAfter());
}
async function lockIdle() {
  if (state.screen === 'kitchen' && activeTimers() > 0) { resetIdle(); return; } // keep running timers in view
  if (state.screen === 'videos' && videoPlaying()) { resetIdle(); return; } // don't lock in the middle of a recipe
  if (document.querySelector('.viewer video')) { resetIdle(); return; } // or a family video
  if (state.screen === 'app' && !sleepLayer.classList.contains('on') && (await api.sound().catch(() => null))?.playing) { resetIdle(); return; } // or a film
  if (state.screen !== 'lock' && state.screen !== 'setup' && state.screen !== 'installer' && state.screen !== 'loading') lock();
}
['pointerdown', 'keydown'].forEach((type) => window.addEventListener(type, resetIdle, { passive: true }));

// Power button: a tap turns the screen off; touching the screen or another tap wakes it. It locks like it does with the
// screen on: after as long without touches as whoever unlocked has chosen.
// (Holding the button for a few seconds turns the device off; systemd-logind does that.)
const sleepLayer = /** @type {HTMLElement} */ (document.getElementById('sleep'));
function sleepScreen() {
  sleepLayer.classList.add('on');
  api.sleepDisplay().catch(() => {});
}
/** @param {boolean} [byItself] a reminder woke it */
function wakeScreen(byItself) {
  if (Date.now() - touched > lockAfter()) lockIdle(); // the device may have slept through the timer
  sleepLayer.classList.remove('on');
  api.wakeDisplay().catch(() => {});
  if (!byItself) resetIdle();
}
sleepLayer.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); wakeScreen(!e.isTrusted); });
async function watchPowerButton() {
  let seen = -1;
  for (;;) {
    try {
      if (seen < 0) { seen = (await api.powerButton()).presses; continue; }
      const { presses } = await api.powerButton(seen);
      if (presses > seen) {
        seen = presses;
        // Only on an installed, set-up screen (the installer and first-run setup have their own buttons), and
        // never in the first seconds after starting (some devices report a stray press while starting up).
        if (state.screen === 'installer' || state.screen === 'setup' || performance.now() < 15000) continue;
        if (sleepLayer.classList.contains('on')) wakeScreen(); else sleepScreen();
      }
    } catch {
      await new Promise((r) => setTimeout(r, 3000)); // the agent is restarting
    }
  }
}

// Block the browser's own long-press menu and pinch zoom on the wall screen.
window.addEventListener('contextmenu', (e) => e.preventDefault());

async function start() {
  const root = /** @type {HTMLElement} */ (document.getElementById('app'));
  for (let attempt = 0; ; attempt++) {
    try {
      const status = await refreshStatus();
      // On the Grevbian USB stick, Grev Home is the installer.
      go(status.installer ? 'installer' : status.setupComplete ? 'lock' : 'setup');
      resetIdle();
      watchPowerButton();
      if (!status.installer) { startReminders(); startStatusBar(); hideApps(true); watchApps(); }
      return;
    } catch {
      root.textContent = attempt < 3 ? '' : 'Waiting for Grevbian…';
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

setRadioOpener(() => go('radio'));
start();
