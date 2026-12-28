// @ts-check
// Grev Home app entry: loads state from the GrevOS Agent and switches between screens.
import { api, setMemberSession, reportScreen } from './api.js';
import { closeOverlay, h, setDateFormat, toast } from './ui.js';
import { startMinimise } from './minimise.js';
import { applyAppearance } from './appearance.js';
import { renderSetup } from './views/setup.js';
import { welcomeTablet } from './welcome.js';
import { renderLock } from './views/lock.js';
import { renderHome, renderCategory } from './views/home.js';
import { sidePanel, sideOf, reloadSide } from './side-panel.js';
import { statusBar, startStatusBar } from './status-bar.js';
import { copyNotifications, forgetPrivateNotifications } from './notifications.js';
import { around, inApp, tell } from './in-app.js';
import { renderSettings } from './views/settings.js';
import { renderAdmin } from './views/admin.js';
import { renderCalendar } from './views/calendar.js';
import { renderOrganiser } from './views/organiser.js';
import { renderMeals, cooking } from './views/meals.js';
import { renderKitchen, activeTimers, startTimerFor } from './views/kitchen.js';
import { renderVideos, videoPlaying, foundVideo } from './views/videos.js';
import { playOnYouTube, openAppById } from './apps.js';
import { renderInstaller } from './views/installer.js';
import { renderStore } from './views/store.js';
import { renderStock } from './views/stock.js';
import { renderRecords, renderHub } from './views/family.js';
import { renderSmartHome } from './views/smarthome.js';
import { renderDots } from './views/dots.js';
import { renderWeather } from './views/weather.js';
import { renderRadio } from './views/radio.js';
import { renderTv } from './views/tv.js';
import { renderEmergency } from './views/family.js';
import { renderFiles } from './views/files.js';
import { renderPhotos } from './views/photos.js';
import { renderRoutines } from './views/routines.js';
import { renderToday } from './views/today.js';
import { renderWeek } from './views/week.js';
import { renderNews } from './views/news.js';
import { renderMoney } from './views/money.js';
import { renderVotes } from './views/votes.js';
import { renderGuests } from './views/guests.js';
import { renderSchool } from './views/school.js';
import { renderWhiteboard } from './views/whiteboard.js';
import { renderVoice } from './views/voice.js';
import { renderSearch } from './views/search.js';
import { renderFeelings } from './views/feelings.js';
import { renderAccount } from './views/account.js';
import { stopMedia, pauseMedia } from './media-controls.js';
import { setRadioOpener, play as playStation, stop as stopStation, nowPlaying } from './player.js';
import { startReminders } from './reminders.js';
import { onChange, startChanges } from './changes.js';
import { offerUpdate } from './update-prompt.js';

// Everything it needs has loaded: the page only falls back to the separate files if the bundled copy never gets here.
document.documentElement.dataset.started = '';

if (!inApp) startMinimise();

/**
 * Shared app state.
 * @typedef {{ grevId: string, name: string, colour: string, hasPin: boolean, isAdmin: boolean, birthday?: string | null,
 *   pinKind: string | null, autoLock: number, role: 'admin' | 'adult' | 'child', work: import('./views/work.js').Work | null, school: import('./views/work.js').Work | null }} Member
 * @typedef {{ installer?: boolean, setupComplete: boolean, household: string | null, members: Member[], location: any, timeFormat: string, dateFormat: string, familyAutoLock: number, aiButton: string,
 *   appearance?: import('./appearance.js').Appearance, holiday?: { from: string, to: string, note: string | null } | null,
 *   bedtime?: { time: string, dim: boolean, announce: boolean } | null, weekSummary?: { on: boolean, day: number, time: string, announce: boolean },
 *   mealIdeas?: { on: boolean, time: string, announce: boolean } }} Status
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

/** Whether the family's away on holiday today (holiday mode in Settings). */
export function awayToday() {
  const away = state.status && state.status.holiday;
  if (!away) return false;
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return today >= away.from && today <= away.to;
}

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
/** @type {(() => boolean) | null} */
let closePart = null;

/** For a screen with something open on it: ← closes that first. @param {() => boolean} close whether there was anything to close */
export function onBack(close) { closePart = close; }

/** Whether ← or → has somewhere to go. @param {-1 | 1} step */
export const canTravel = (step) => !!visited[at + step];

/** ← and → on the top bar. @param {-1 | 1} step */
export function travel(step) {
  if (step < 0 && closePart && closePart()) return;
  if (!canTravel(step)) return;
  const { screen, part, side } = state;
  visited[at] = { screen, part, side };
  at += step;
  show(visited[at]);
}

/** Shows a screen, or one part of it.
 * @param {'category' | 'installer' | 'setup' | 'lock' | 'home' | 'settings' | 'admin' | 'calendar' | 'organiser' | 'meals' | 'kitchen' | 'videos' | 'store' | 'stock' | 'whiteboard' | 'voice' | 'feelings' | 'search' | 'hub' | 'records' | 'smarthome' | 'dots' | 'weather' | 'radio' | 'tv' | 'emergency' | 'files' | 'photos' | 'routines' | 'today' | 'week' | 'news' | 'money' | 'votes' | 'guests' | 'school' | 'account' | 'music' | 'youtube' | 'app'} screen @param {string} [part] */
export function go(screen, part = '') {
  if (screen === 'music' || screen === 'youtube' || screen === 'app') { // full screen in the app, with nothing left over Grev Home
    document.querySelectorAll('body > .assistant-layer').forEach((el) => el.remove());
    if (screen === 'app') openAppById(part);
    else playOnYouTube(screen, part);
    return;
  }
  if (screen === 'radio' && part.startsWith('{')) { // a station the AI found: play it, on the radio page
    try { playStation(JSON.parse(part)); } catch { /* not a station */ }
    part = '';
  }
  const from = { screen: state.screen, part: state.part, side: state.side };
  const to = { screen, part, side: sideOf(screen, part) };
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
  closePart = null;
  if (FULL.includes(screen)) stopMedia();
  closeOverlay();
  // Sheets and the photo viewer belong to the screen that opened them (and must never stay over the lock screen).
  document.querySelectorAll('body > .assistant-layer, body > .viewer:not(.persistent-media)').forEach((el) => el.remove());
  Object.assign(state, to);
  const root = /** @type {HTMLElement} */ (document.getElementById('app'));
  const full = FULL.includes(screen);
  const stage = full ? root : h('main', { class: 'stage' });
  root.classList.toggle('with-panel', !full);
  root.replaceChildren(...(full ? [] : [sidePanel(), h('div', { class: 'page' }, statusBar(), stage)]));
  const views = { installer: renderInstaller, setup: renderSetup, lock: renderLock, home: renderHome, category: renderCategory, settings: renderSettings, admin: renderAdmin, calendar: renderCalendar, organiser: renderOrganiser, meals: renderMeals, kitchen: renderKitchen, videos: renderVideos, store: renderStore, stock: renderStock, hub: renderHub, records: renderRecords, smarthome: renderSmartHome, dots: renderDots, weather: renderWeather, radio: renderRadio, tv: renderTv, emergency: renderEmergency, files: renderFiles, photos: renderPhotos, routines: renderRoutines, today: renderToday, week: renderWeek, news: renderNews, money: renderMoney, votes: renderVotes, guests: renderGuests, school: renderSchool, whiteboard: renderWhiteboard, voice: renderVoice, feelings: renderFeelings, search: renderSearch, account: renderAccount };
  cleanup = /** @type {any} */ (views)[screen](stage) || null;
}

/** The session of whoever unlocked. */
let current = '';
/** Sessions of those who locked the screen lately: their picture opens without a PIN until their time is up. @type {Map<string, { session: string, until: number }>} */
const recent = new Map();

/** @param {string} grevId */
export const recentSession = (grevId) => recent.get(grevId)?.session;

/** @param {Member | null} member @param {string} [session] from unlocking, for their private things */
export function unlockAs(member, session) {
  state.member = member;
  current = session || '';
  setMemberSession(current);
  if (member) recent.delete(member.grevId);
  resetIdle();
  go('home');
  offerUpdate();
}

export function lock() {
  stopMedia();
  if (state.member) {
    const { grevId } = state.member;
    const locked = { session: current, until: touched + lockAfter() };
    recent.set(grevId, locked);
    const end = () => {
      if (recent.get(grevId) !== locked) return; // unlocked again
      if (Date.now() < locked.until) { setTimeout(end, Math.min(locked.until - Date.now(), 5000)); return; } // the device may sleep through a longer one
      recent.delete(grevId);
      api.lockMember(locked.session).catch(() => {});
    };
    end();
  }
  state.member = null;
  setMemberSession('', true);
  document.querySelectorAll('.reminder.private').forEach((el) => el.remove());
  forgetPrivateNotifications();
  go('lock');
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
  if (videoPlaying()) { resetIdle(); return; } // don't lock in the middle of a recipe
  if (cooking()) { resetIdle(); return; }
  if ([...document.querySelectorAll('.viewer video')].some(v => v instanceof HTMLVideoElement && !v.paused && !v.ended)) { resetIdle(); return; } // or a family video
  if (state.screen !== 'lock') {
    const before = touched;
    const session = await api.appSession().catch(() => null);
    if (touched !== before) return;
    if (session && session.state === 'running') { resetIdle(); return; } // someone's using an app
  }
  if (state.screen !== 'lock' && state.screen !== 'setup' && state.screen !== 'installer' && state.screen !== 'loading') lock();
}
if (!inApp) ['pointerdown', 'keydown'].forEach((type) => window.addEventListener(type, resetIdle, { passive: true }));

// Power button: a tap locks and turns the screen off; touching the screen or another tap wakes it.
// (Holding the button for a few seconds turns the device off; systemd-logind does that.)
const sleepLayer = /** @type {HTMLElement} */ (document.getElementById('sleep'));
function sleepScreen() {
  if (state.screen !== 'lock') lock();
  sleepLayer.classList.add('on');
  api.sleepDisplay().catch(() => {});
}
/** @param {boolean} [byItself] a reminder woke it */
function wakeScreen(byItself) {
  sleepLayer.classList.remove('on');
  api.wakeDisplay().catch(() => {});
  if (!byItself) resetIdle();
}
sleepLayer.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); wakeScreen(!e.isTrusted); });
/** Something said to a Dot that opens a page here ("play ... on YouTube"): open it, with the answer. */
function watchDots() {
  onChange('show', ({ shown: show }, first) => {
    if (first || !show) return;
    // A song's sound asked for while the screen is locked: it plays behind the lock screen.
    if (show.show.screen === 'sound') {
      try { playStation(JSON.parse(show.show.part)); } catch { /* not a station */ }
      return;
    }
    // "Pause" or "close" said to a Dot, locked or not: a song behind the lock screen stops, and Grev Home's own
    // player pauses or closes (the apps are paused or closed by the agent).
    if (show.show.screen === 'pause' || show.show.screen === 'close') {
      if (nowPlaying()?.id.startsWith('song:')) stopStation();
      if (show.show.screen === 'pause') pauseMedia(); else stopMedia();
      return;
    }
    // "Goodnight" said to a Dot: the screen locks and goes to sleep.
    if (show.show.screen === 'sleep') { stopMedia(); sleepScreen(); return; }
    // A timer set on a Dot runs here, locked or not.
    if (show.show.screen === 'timer') { startTimerFor(show.show.part, show.show.title); return; }
    if (!state.status || state.screen === 'lock' || state.screen === 'installer' || state.screen === 'setup') return;
    foundVideo(show.show.part, show.show.title);
    go(show.show.screen, show.show.part);
    if (show.text) toast(`${show.dot}: ${show.text}`);
  });
}

function watchPowerButton() {
  onChange('presses', (_, first) => {
    // Only on an installed, set-up screen (the installer and first-run setup have their own buttons), and
    // never in the first seconds after starting (some devices report a stray press while starting up).
    if (first || state.screen === 'installer' || state.screen === 'setup' || performance.now() < 15000) return;
    if (sleepLayer.classList.contains('on')) wakeScreen(); else sleepScreen();
  });
}

// Block the browser's own long-press menu and pinch zoom on the wall screen.
window.addEventListener('contextmenu', (e) => e.preventDefault());
// Holding a picture would drag it, and offer to split the screen.
window.addEventListener('dragstart', (e) => e.preventDefault());

async function start() {
  const root = /** @type {HTMLElement} */ (document.getElementById('app'));
  for (let attempt = 0; ; attempt++) {
    try {
      const status = await refreshStatus();
      // On the Grevbian USB stick, Grev Home is the installer.
      go(status.installer ? 'installer' : status.setupComplete ? 'lock' : 'setup');
      if (state.screen === 'lock') welcomeTablet();
      resetIdle();
      watchPowerButton();
      if (!status.installer) { startReminders(); startStatusBar(); watchDots(); setInterval(offerUpdate, 10 * 60 * 1000); reportScreen(); setInterval(reportScreen, 60 * 1000); }
      startChanges();
      return;
    } catch {
      root.textContent = attempt < 3 ? '' : 'Waiting for Grevbian…';
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

/** Only the bars, around an open app. app-bars calls this again when the app comes back or there's a notification. */
let stageSize = '';
async function showBars() {
  const { who, app, notifications } = around();
  const first = state.screen !== 'app';
  await refreshStatus();
  state.member = state.status?.members.find((m) => m.grevId.toLowerCase() === who) || null;
  state.screen = 'app';
  state.side = `open:${app}`;
  copyNotifications(notifications, first);
  document.querySelectorAll('body > .assistant-layer').forEach((el) => el.remove());
  const root = /** @type {HTMLElement} */ (document.getElementById('app'));
  const stage = h('main', { class: 'stage' });
  root.classList.add('with-panel');
  root.replaceChildren(...(who ? [sidePanel()] : []), h('div', { class: 'page' }, statusBar(), stage));
  if (who && !first) reloadSide();
  const measure = () => {
    const { left, top } = stage.getBoundingClientRect();
    const now = `${left},${top}`;
    if (now === stageSize) return;
    stageSize = now;
    document.documentElement.style.setProperty('--stage-left', `${left}px`);
    document.documentElement.style.setProperty('--stage-top', `${top}px`);
    tell('stage', { left, top });
  };
  measure();
  new ResizeObserver(measure).observe(stage);
}

async function startBars() {
  document.documentElement.classList.add('in-app');
  document.body.prepend(h('div', { class: 'bars-back' }));
  while (!(await showBars().then(() => true, () => false))) await new Promise((r) => setTimeout(r, 500));
  startStatusBar();
  startChanges();
  Object.assign(window, { grevosShow: () => showBars().catch(() => {}).then(() => tell('shown')), grevosNotify: () => copyNotifications(around().notifications, false) });
  await document.fonts.ready;
  tell('ready');
}

setRadioOpener(() => go('radio'));
if (inApp) startBars(); else start();
