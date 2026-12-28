// @ts-check
// The bar along the top of every screen after unlocking: the time, Wi-Fi, battery and so on. Tapping those opens the
// notifications, with the volume and brightness. The volume buttons show the volume on any screen.
import { mediaControls } from './media-controls.js';
import { api } from './api.js';
import { onChange } from './changes.js';
import { h, avatar, formatTime } from './ui.js';
import { state, go, travel, canTravel } from './main.js';
import { askLabel, openAssistant } from './assistant.js';
import { notifications, onNotifications, seenNotifications, clearNotifications, shownAt } from './notifications.js';
import { soundCard, brightnessCard } from './views/device-settings.js';
import { openSettings } from './views/settings.js';
import { around, inApp, tell } from './in-app.js';

/** @type {{ percent: number, status: string, onCharger: boolean | null } | null} */
let battery = null;
/** @type {{ available: boolean, connected: boolean, ssid: string | null, wired: boolean } | null} */
let wifi = null;
let muted = false;

const hasBattery = () => battery !== null && battery.percent >= 0;
const onBattery = () => battery !== null && hasBattery() && (battery.onCharger === null ? battery.status === 'Discharging' : !battery.onCharger);

const time = h('b');
const wifiIcon = h('span', { class: 'wifi-icon' });
wifiIcon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 9a15 15 0 0 1 20 0M5.5 13a10 10 0 0 1 13 0M9 17a5 5 0 0 1 6 0"/><circle cx="12" cy="20" r="1.4"/></svg>';
const level = h('i');
const percent = h('span');
const batteryIcon = h('span', { class: 'battery' }, h('span', { class: 'battery-icon' }, level), percent);
const mutedIcon = h('span', { 'aria-label': 'Muted' }, '🔇');
const bell = h('span');
const actions = h('span', { class: 'row' });
const arrow = (/** @type {-1 | 1} */ step, /** @type {string} */ name, /** @type {string} */ sign) =>
  /** @type {HTMLButtonElement} */ (h('button', { class: 'arrow', 'aria-label': name, onClick: () => (inApp ? tell(step < 0 ? 'back' : 'forward') : travel(step)) }, sign));
const [back, forward] = [arrow(-1, 'Back', '←'), arrow(1, 'Forward', '→')];
const account = h('button', { class: 'chip', 'aria-label': 'Account settings', onClick: () => (inApp ? tell('account') : go('account')) });
const ask = h('button', { class: 'ask-grev', onClick: () => (inApp ? tell('ask') : openAssistant()) });
const find = h('button', { class: 'find', 'aria-label': 'Search', onClick: () => (inApp ? tell('search') : go('search', 'new')) }, '🔍');
/** An app has no keyboard, copy or paste of its own to show, so these join the bar around one. */
const appTools = [
  h('button', { class: 'find', 'aria-label': 'Copy and paste', onClick: openEditing }, '✂️'),
  h('button', { class: 'find', 'aria-label': 'Keyboard', onClick: () => tell('keyboard') }, '⌨️')];
const bar = h('header', { class: 'status-bar' },
  h('button', { class: 'logo', 'aria-label': 'Home', onClick: () => (inApp ? tell('home') : go('home')) }, h('img', { src: 'assets/grev-home-wordmark.png', alt: '' })), back, forward,
  h('span', { class: 'spacer' }), mediaControls, actions, find, ask, account,
  h('button', { class: 'status', 'aria-label': 'Notifications and volume', onClick: openPanel }, bell, mutedIcon, wifiIcon, batteryIcon, time));

/** The clock, written only when the minute changes (it's checked every second). */
function paintTime() {
  const now = formatTime(new Date(), state.status ? state.status.timeFormat : '24h');
  if (time.textContent !== now) time.textContent = now;
}

function paint() {
  paintTime();
  const unseen = notifications().filter((n) => !n.seen).length;
  bell.textContent = unseen ? `🔔 ${unseen}` : '🔔';
  mutedIcon.hidden = !muted;
  wifiIcon.hidden = !wifi || !wifi.available || (wifi.wired && !wifi.connected);
  wifiIcon.classList.toggle('off', !!wifi && !wifi.connected);
  batteryIcon.hidden = !onBattery();
  if (battery) {
    level.style.width = `${battery.percent}%`;
    percent.textContent = `${battery.percent}%`;
    batteryIcon.classList.toggle('low', battery.percent <= 20);
  }
}

/** @param {HTMLElement[]} buttons this screen's own, such as Edit on the home page */
export function barActions(...buttons) {
  actions.replaceChildren(...buttons);
  ask.hidden = buttons.length > 1; // to make room
}

export function statusBar() {
  const who = state.member;
  account.replaceChildren(who ? avatar(who) : h('span', { class: 'avatar', style: { background: 'linear-gradient(135deg,#2fc7ff,#8b5cf6)' } }, '🏠'), who ? who.name : 'Family');
  ask.textContent = askLabel();
  barActions();
  back.disabled = inApp ? around().kind !== 'web' : !canTravel(-1);
  forward.disabled = inApp ? around().kind !== 'web' : !canTravel(1);
  if (inApp) {
    actions.replaceChildren(...appTools);
    for (const el of [find, ask, account]) el.hidden = !around().who; // the terminal and sign-in pages are no one's
  }
  paint();
  return bar;
}

/** Copy, paste and so on, for the app: just under the bar, over the app. */
function openEditing() {
  const layer = h('div', { class: 'assistant-layer clear' });
  const close = () => { layer.remove(); tell('lower'); };
  layer.addEventListener('click', close);
  layer.append(h('div', { class: 'card edit-menu' }, ...[['selectall', 'Select all'], ['copy', 'Copy'], ['cut', 'Cut'], ['paste', 'Paste']]
    .map(([what, name]) => h('button', { onClick: () => tell(what) }, name))));
  document.body.append(layer);
  tell('raise');
}

function openPanel() {
  const layer = h('div', { class: 'assistant-layer' });
  const close = () => { layer.remove(); if (inApp) tell('lower'); };
  layer.addEventListener('click', (e) => { if (e.target === layer) close(); });
  const list = h('div', { class: 'card' });
  const paintList = () => {
    const all = notifications();
    list.replaceChildren(
      h('div', { class: 'row' }, h('h2', null, 'Notifications'), h('span', { class: 'spacer' }),
        all.length && !inApp ? h('button', { onClick: () => { clearNotifications(); paintList(); } }, 'Clear') : ''),
      ...all.map((n) => h('div', { class: 'list-item' }, h('span', null, n.icon),
        h('div', { style: { flex: '1' } }, h('div', { class: 'medium' }, n.title), h('div', { class: 'muted small-text' }, n.detail)),
        h('span', { class: 'muted small-text' }, shownAt(n)))),
      all.length ? '' : h('p', { class: 'muted' }, 'Nothing new. Calendar events, reminders and rain show here.'));
  };
  paintList();
  seenNotifications();
  const network = wifi && wifi.connected ? `📶 ${wifi.ssid || 'Wi-Fi'}` : wifi && wifi.wired ? 'Network cable' : '📶 Not connected';
  layer.append(h('div', { class: 'notification-panel' },
    h('div', { class: 'row' },
      h('button', { onClick: () => (inApp ? tell('side:settings') : openSettings('wifi')) }, network),
      battery && hasBattery() ? (state.member && state.member.isAdmin
        ? h('button', { onClick: () => (inApp ? tell('side:admin') : go('admin', 'health')) }, `${onBattery() ? '🔋' : '🔌'} ${battery.percent}%`)
        : h('span', { class: 'muted' }, `${onBattery() ? '🔋' : '🔌'} ${battery.percent}%`)) : '',
      h('span', { class: 'spacer' }),
      h('button', { class: 'round', 'aria-label': 'Close', onClick: close }, '✕')),
    list, soundCard(), brightnessCard()));
  document.body.append(layer);
  if (inApp) tell('raise');
}

/** The volume, for a moment, after a volume button. @param {{ volume: number, muted: boolean }} sound */
function showVolume(sound) {
  let el = document.getElementById('volume');
  if (!el) { el = h('div', { id: 'volume' }); document.body.append(el); }
  const box = el;
  box.replaceChildren(h('span', null, sound.muted ? '🔇' : '🔊'), h('progress', { max: '100', value: sound.muted ? 0 : sound.volume }), h('b', null, sound.muted ? 'Muted' : `${sound.volume}%`));
  clearTimeout(Number(box.dataset.timer));
  box.dataset.timer = String(setTimeout(() => box.remove(), 2000));
}

function watchVolume() {
  onChange('sound', ({ sound }, first) => {
    if (!first) showVolume(sound);
    muted = sound.muted;
    paint();
  });
}

async function check() {
  if (document.getElementById('sleep')?.classList.contains('on')) return;
  [battery, wifi] = await Promise.all([api.battery().then((b) => b.battery).catch(() => null), api.wifiStatus().catch(() => null)]);
  paint();
}

export function startStatusBar() {
  onNotifications(paint);
  watchVolume();
  check();
  setInterval(check, 30 * 1000);
  setInterval(paintTime, 1000);
}
