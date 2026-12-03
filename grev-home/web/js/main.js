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
  /** The category page (side-panel.js) last opened, or '' for the home page. "Back" goes there. */
  category: '',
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

/** Shows a screen. 'back' is the home or category page the current one was opened from.
 * @param {'back' | 'category' | 'installer' | 'setup' | 'lock' | 'home' | 'settings' | 'calendar' | 'organiser' | 'kitchen' | 'videos' | 'store' | 'stock' | 'hub' | 'records' | 'smarthome' | 'weather' | 'radio' | 'emergency' | 'files' | 'photos' | 'routines' | 'today' | 'money' | 'votes' | 'guests' | 'school' | 'account'} screen */
export function go(screen) {
  if (screen === 'back') screen = state.category ? 'category' : 'home';
  if (screen === 'home' || screen === 'lock') state.category = '';
  if (cleanup) { cleanup(); cleanup = null; }
  closeOverlay();
  // Sheets and the photo viewer belong to the screen that opened them (and must never stay over the lock screen).
  document.querySelectorAll('body > .assistant-layer, body > .viewer').forEach((el) => el.remove());
  state.screen = screen;
  const root = /** @type {HTMLElement} */ (document.getElementById('app'));
  const full = FULL.includes(screen);
  const stage = full ? root : h('main', { class: 'stage' });
  root.classList.toggle('with-panel', !full);
  root.replaceChildren(...(full ? [] : [sidePanel(), h('div', { class: 'page' }, statusBar(), stage)]));
  const views = { installer: renderInstaller, setup: renderSetup, lock: renderLock, home: renderHome, category: renderCategory, settings: renderSettings, calendar: renderCalendar, organiser: renderOrganiser, kitchen: renderKitchen, videos: renderVideos, store: renderStore, stock: renderStock, hub: renderHub, records: renderRecords, smarthome: renderSmartHome, weather: renderWeather, radio: renderRadio, emergency: renderEmergency, files: renderFiles, photos: renderPhotos, routines: renderRoutines, today: renderToday, money: renderMoney, votes: renderVotes, guests: renderGuests, school: renderSchool, account: renderAccount };
  cleanup = views[screen](stage) || null;
}

/** @param {Member | null} member @param {string} [session] from unlocking, for their private things */
export function unlockAs(member, session) {
  state.member = member;
  setMemberSession(session || '');
  resetIdle();
  go('home');
}

export function lock() {
  if (state.member) api.lockMember().catch(() => {});
  state.member = null;
  setMemberSession('');
  document.querySelectorAll('.reminder.private').forEach((el) => el.remove());
  forgetPrivateNotifications();
  go('lock');
}

// Return to the lock screen after a while without touches: as long as whoever unlocked has chosen.
let idleTimer = 0;
export function resetIdle() {
  clearTimeout(idleTimer);
  const minutes = state.member ? state.member.autoLock : state.status ? state.status.familyAutoLock : 2;
  idleTimer = setTimeout(() => {
    if (state.screen === 'kitchen' && activeTimers() > 0) { resetIdle(); return; } // keep running timers in view
    if (state.screen === 'videos' && videoPlaying()) { resetIdle(); return; } // don't lock in the middle of a recipe
    if (document.querySelector('.viewer video')) { resetIdle(); return; } // or a family video
    if (state.screen !== 'lock' && state.screen !== 'setup' && state.screen !== 'installer' && state.screen !== 'loading') lock();
  }, minutes * 60 * 1000);
}
['pointerdown', 'keydown'].forEach((type) => window.addEventListener(type, resetIdle, { passive: true }));

// Power button: a tap locks Grev Home and turns the screen off; touching the screen or another tap wakes it.
// (Holding the button for a few seconds turns the device off; systemd-logind does that.)
const sleepLayer = /** @type {HTMLElement} */ (document.getElementById('sleep'));
function sleepScreen() {
  if (state.screen !== 'setup' && state.screen !== 'loading') lock();
  sleepLayer.classList.add('on');
  api.sleepDisplay().catch(() => {});
}
function wakeScreen() {
  sleepLayer.classList.remove('on');
  api.wakeDisplay().catch(() => {});
  resetIdle();
}
sleepLayer.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); wakeScreen(); });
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
      if (!status.installer) { startReminders(); startStatusBar(); }
      return;
    } catch {
      root.textContent = attempt < 3 ? '' : 'Waiting for Grevbian…';
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

setRadioOpener(() => go('radio'));
start();
