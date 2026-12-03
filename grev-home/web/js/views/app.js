// @ts-check
// An open app. Its window is the kiosk's, not part of this page: the page says where there is room for it, and hides it
// while something of Grev Home's is in the way.
import { api } from '../api.js';
import { h } from '../ui.js';
import { state, onTravel } from '../main.js';
import { barActions } from '../status-bar.js';
import { appIcon, appInfo, closeApp, isOther, loadStore, openApps, profile, startApp, watchApps } from '../apps.js';

/** Where the kiosk last put which app, and where it should. */
let told = '';
let wanted = '';
let telling = false;

/** @param {object} view */
async function tell(view) {
  wanted = JSON.stringify(view);
  if (telling) return;
  telling = true;
  await null; // one page may follow another straight away
  while (wanted !== told) {
    const now = wanted;
    try { await api.showApp(JSON.parse(now)); told = now; } catch { await new Promise((r) => setTimeout(r, 1000)); }
  }
  telling = false;
}

/** @param {boolean} [locked] the terminal and sign-in pages close too */
export const hideApps = (locked) => tell({ app: null, locked: !!locked });

/** Parts of the page that an open app leaves room for, or that show on the top bar. */
const SMALL = '#app, #overlay, #toast, #sleep, #volume, #reminders, #timer-chip, .now-playing, .confetti, script';

/** The room there is for the app, or null. @param {HTMLElement} area */
function room(area) {
  if (document.getElementById('sleep')?.classList.contains('on') || document.getElementById('overlay')?.childElementCount) return null;
  let { left, top, right, bottom } = area.getBoundingClientRect();
  for (const el of document.body.children) {
    if (el.matches(SMALL) || !el.getClientRects().length) continue;
    const drawer = el.querySelector(':scope > .notification-panel, :scope > .assistant-panel');
    if (!drawer) return null;
    right = Math.min(right, drawer.getBoundingClientRect().left);
  }
  for (const el of document.querySelectorAll('#reminders > *')) top = Math.max(top, el.getBoundingClientRect().bottom + 10);
  if (right - left < 300 || bottom - top < 200) return null;
  // In the screen's pixels, whatever the size of the text.
  const scale = (innerWidth / /** @type {HTMLElement} */ (document.getElementById('app')).getBoundingClientRect().width) * devicePixelRatio;
  const [x, y] = [Math.round(left * scale), Math.round(top * scale)];
  return { x, y, width: Math.round(right * scale) - x, height: Math.round(bottom * scale) - y };
}

/** @param {HTMLElement} root */
export function renderApp(root) {
  const id = state.part;
  const area = h('div', { class: 'app-area' });
  const paint = () => {
    const app = appInfo(id);
    area.replaceChildren(appIcon(app, true), h('h1', null, `Opening ${app.name}…`),
      isOther(id) ? '' : h('p', { class: 'muted' }, state.member ? `Signed in as ${state.member.name}` : 'Family sign-ins'));
  };
  paint();
  root.append(area);

  const place = () => {
    const at = room(area);
    const style = getComputedStyle(document.documentElement);
    const colour = (/** @type {string} */ name) => style.getPropertyValue(name).trim();
    if (at) tell({ app: id, profile: profile(), ...at, colours: { board: colour('--bg-2'), key: colour('--panel-solid'), line: colour('--line'), text: colour('--text'), accent: colour('--accent') } });
    else hideApps();
  };
  const sizes = new ResizeObserver(place);
  sizes.observe(area);
  const changes = new MutationObserver(place);
  changes.observe(document.body, { childList: true });
  for (const part of ['overlay', 'reminders']) {
    const el = document.getElementById(part);
    if (el) changes.observe(el, { childList: true });
  }
  changes.observe(/** @type {HTMLElement} */ (document.getElementById('sleep')), { attributes: true });
  document.body.classList.add('in-app');
  place();

  barActions(h('span', { class: 'row' },
    h('button', { class: 'arrow', 'aria-label': 'Keyboard', onClick: () => api.pressApp('keyboard').catch(() => {}) }, '⌨️'),
    h('button', { class: 'arrow', 'aria-label': 'Close this app', onClick: () => closeApp(id) }, '✕')));
  // ← and → go through the app's own pages first.
  onTravel((step) => {
    const open = openApps().find((a) => a.app === id);
    if (!open || !(step < 0 ? open.back : open.forward)) return false;
    api.pressApp(step < 0 ? 'back' : 'forward').catch(() => {});
    return true;
  });

  if (isOther(id)) watchApps();
  else startApp(id);
  loadStore().then(() => { if (area.isConnected) paint(); }, () => {});

  return () => {
    sizes.disconnect();
    changes.disconnect();
    document.body.classList.remove('in-app');
    hideApps();
  };
}
