// @ts-check
// GrevStore: add apps to Grev Home - websites like Netflix (full screen in Firefox) and apps from Flathub. Only
// apps in the GrevStore catalogue can be added, and an admin approves adding and removing.
import { api } from '../api.js';
import { h, toast } from '../ui.js';
import { go } from '../main.js';
import { adminApproval } from '../admin.js';
import { appIcon, openApp } from '../apps.js';

/** @typedef {import('../apps.js').StoreApp} StoreApp */
/** @typedef {import('../apps.js').StoreData} StoreData */

/** @param {StoreApp} app */
function where(app) {
  if (app.kind === 'browser') return 'Built into Grevbian';
  if (app.kind === 'web') return 'Opens full screen in Firefox';
  return app.size ? `From Flathub · ${app.size}` : 'From Flathub';
}

/** @param {StoreApp} app */
function badge(app) {
  if (app.state === 'installing') return h('span', { class: 'badge busy' }, 'Installing…');
  if (app.state === 'removing') return h('span', { class: 'badge busy' }, 'Removing…');
  if (app.state === 'failed') return h('span', { class: 'badge bad' }, 'Needs another try');
  if (app.isDefaultBrowser) return h('span', { class: 'badge on' }, '✓ Default browser');
  if (app.onHome) return h('span', { class: 'badge on' }, '✓ On Grev Home');
  if (app.builtIn) return h('span', { class: 'badge' }, 'Built in');
  return null;
}

/** @param {HTMLElement} root @param {string} [startWith] an app id to show first */
export function renderStore(root, startWith) {
  /** @type {StoreData | null} */
  let data = null;
  /** @type {string | null} */
  let detail = startWith || null;
  let timer = 0;
  let stopped = false;
  let busy = false;

  const title = h('span', { class: 'title' }, 'GrevStore');
  const back = h('button', { onClick: () => { if (detail) { detail = null; paint(); } else go('home'); } }, '← Home');
  const body = h('div', { class: 'store-body' }, h('p', { class: 'muted' }, 'Loading…'));

  async function load() {
    clearTimeout(timer);
    try { data = await api.store(); } catch (e) { toast(/** @type {Error} */ (e).message); }
    if (stopped) return;
    paint();
    // Follow installs as they happen.
    if (data && data.apps.some((a) => a.state === 'installing' || a.state === 'removing')) timer = setTimeout(load, 1500);
  }

  /** @param {StoreApp} app @param {'install' | 'remove'} what */
  async function change(app, what) {
    if (busy) return;
    const approval = await adminApproval();
    if (!approval) return;
    busy = true;
    try {
      if (what === 'install') {
        await api.installApp(app.id, approval);
        toast(app.kind === 'flatpak' && app.state !== 'installed' ? `Installing ${app.name}…` : `${app.name} is on Grev Home`);
      } else {
        await api.removeApp(app.id, approval);
        toast(app.builtIn ? `${app.name} is off the home screen` : `Removing ${app.name}`);
      }
    } catch (e) {
      toast(/** @type {Error} */ (e).message);
    } finally {
      busy = false;
    }
    await load();
  }

  function paint() {
    if (!data) return;
    back.textContent = detail ? '← GrevStore' : '← Home';
    const app = detail ? data.apps.find((a) => a.id === detail) : null;
    title.textContent = app ? app.name : 'GrevStore';
    body.replaceChildren(...(app ? productPage(app) : catalogue(data.apps)));
  }

  /** @param {StoreApp} app */
  async function makeDefault(app) {
    if (busy) return;
    const approval = await adminApproval();
    if (!approval) return;
    busy = true;
    try {
      await api.setDefaultBrowser(app.id, approval);
      toast(`The Internet tile opens ${app.name} now`);
    } catch (e) {
      toast(/** @type {Error} */ (e).message);
    } finally {
      busy = false;
    }
    await load();
  }

  /** @param {StoreApp[]} apps */
  function catalogue(apps) {
    const categories = [...new Set(apps.map((a) => a.category))];
    return [
      h('p', { class: 'muted store-intro' }, 'Add apps to Grev Home. They open full screen; swipe up from the bottom edge to come back.'),
      ...categories.flatMap((category) => [
        h('div', { class: 'label store-label' }, category),
        h('div', { class: 'store-grid' }, ...apps.filter((a) => a.category === category).map((a) =>
          h('button', { class: 'store-card', onClick: () => { detail = a.id; paint(); } },
            appIcon(a),
            h('div', { class: 'store-card-text' }, h('div', { class: 'name' }, a.name), h('div', { class: 'small muted' }, a.summary), badge(a))))),
      ]),
    ];
  }

  /** @param {StoreApp} app */
  function productPage(app) {
    const actions = h('div', { class: 'row' });
    const add = (/** @type {string} */ label) => h('button', { class: 'primary', onClick: () => change(app, 'install') }, label);
    const open = h('button', { class: 'primary', onClick: () => openApp(app) }, `Open ${app.name}`);
    const remove = (/** @type {string} */ label) => h('button', { class: 'danger', onClick: () => change(app, 'remove') }, label);
    switch (app.state) {
      case 'available':
        actions.append(add(app.kind === 'flatpak' ? 'Install' : 'Add to Grev Home'));
        break;
      case 'installed':
        actions.append(open);
        if (app.isBrowser && !app.isDefaultBrowser) actions.append(h('button', { onClick: () => makeDefault(app) }, 'Make it the default browser'));
        if (app.isDefaultBrowser) { /* it is the Internet tile; it can't be taken off or removed while it is the default */ }
        else if (app.builtIn) actions.append(app.onHome ? remove('Take off the home screen') : add('Add to Grev Home'));
        else actions.append(remove('Remove'));
        break;
      case 'failed':
        actions.append(add('Try again'), remove('Remove'));
        break;
      default:
        actions.append(h('button', { disabled: true }, app.state === 'installing' ? 'Installing…' : 'Removing…'));
    }

    const busyNow = app.state === 'installing' || app.state === 'removing';
    return [h('div', { class: 'card store-product' },
      h('div', { class: 'row' },
        appIcon(app, true),
        h('div', { class: 'store-product-head' },
          h('h2', null, app.name),
          h('div', { class: 'muted' }, `${app.category} · ${where(app)}`),
          badge(app))),
      h('p', { class: 'store-summary' }, app.summary),
      h('p', { class: 'muted' }, app.description),
      busyNow ? h('div', { class: 'progress' }, h('i')) : null,
      busyNow && app.message ? h('div', { class: 'muted small-text' }, app.message) : null,
      app.state === 'failed' && app.message ? h('div', { class: 'error-text' }, app.message) : null,
      actions,
      app.isDefaultBrowser ? h('div', { class: 'muted small-text' }, 'This is the browser the Internet tile on the home screen opens. To change it, install another browser and make that the default.') : null,
      app.state === 'available' ? h('div', { class: 'muted small-text' }, 'An admin approves adding and removing apps.') : null)];
  }

  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, back, title, h('span', { class: 'spacer' })), body));
  load();
  return () => { stopped = true; clearTimeout(timer); };
}
