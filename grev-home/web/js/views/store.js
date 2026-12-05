// @ts-check
// GrevStore: add apps to Grev Home - websites like Netflix (full screen in Firefox), and any app on Flathub, the app
// store for Linux. An admin approves adding and removing.
import { api } from '../api.js';
import { h, toast, openKeyboard } from '../ui.js';
import { onBack } from '../main.js';
import { adminApproval } from '../admin.js';
import { appIcon, openApp } from '../apps.js';

/** @typedef {import('../apps.js').StoreApp} StoreApp */
/** @typedef {import('../apps.js').StoreData} StoreData */

/** Flathub's categories (FlathubService.cs). @type {[string, string][]} */
const MORE = [['', '🔥 Popular'], ['game', '🎮 Games'], ['audiovideo', '🎵 Music and video'], ['graphics', '🎨 Photos and art'], ['education', '🎓 Learning'], ['network', '🌐 Internet'], ['office', '📄 Office'], ['utility', '🧰 Tools']];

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
  /** What's being looked at on Flathub. @type {{ words: string, category: string, page: number, apps: StoreApp[], busy: boolean, last: boolean } | null} */
  let more = null;
  /** The app found there that was opened. @type {StoreApp | null} */
  let found = null;
  let scrolled = 0;
  onBack(() => {
    if (!detail && !more) return false;
    const back = detail ? scrolled : 0;
    if (detail) detail = null; else more = null;
    paint();
    body.scrollTop = back;
    return true;
  });
  const body = h('div', { class: 'store-body' }, h('p', { class: 'muted' }, 'Loading…'));

  async function load() {
    clearTimeout(timer);
    try { data = await api.store(); } catch (e) { toast(/** @type {Error} */ (e).message); }
    if (stopped) return;
    paint();
    // Follow installs as they happen.
    if (data && data.apps.some((a) => a.state === 'installing' || a.state === 'removing')) timer = setTimeout(load, 1500);
  }

  /** @param {string} words @param {string} category @param {boolean} [next] the next page */
  async function browse(words, category, next) {
    /** @type {NonNullable<typeof more>} */
    const looking = more = next && more ? { ...more, page: more.page + 1, busy: true } : { words, category, page: 1, apps: [], busy: true, last: false };
    paint();
    try {
      const r = await api.findApps(words, category, looking.page);
      looking.apps = [...looking.apps, ...r.apps.filter((/** @type {StoreApp} */ a) => !looking.apps.some((x) => x.id === a.id))];
      looking.last = r.apps.length < 20; // some are left out of each page
      if (r.error) toast(r.error);
    } catch (e) { toast(/** @type {Error} */ (e).message); }
    looking.busy = false;
    if (!stopped && more === looking && !detail) paint();
  }

  /** @param {StoreApp} app */
  function openProduct(app) {
    scrolled = body.scrollTop;
    detail = app.id;
    found = app;
    paint();
    body.scrollTop = 0;
    if (app.flatpak && !app.size) api.findApp(app.flatpak).then((full) => { if (detail === app.id) { found = full; paint(); } }).catch(() => {});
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
        toast(app.builtIn ? `${app.name} is off Grev Home` : `Removing ${app.name}`);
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
    const app = detail ? data.apps.find((a) => a.id === detail) || (found && found.id === detail ? { ...found, state: /** @type {const} */ ('available'), onHome: false } : null) : null;
    title.textContent = app ? app.name : 'GrevStore';
    body.replaceChildren(...(app ? productPage(app) : more ? flathub(more) : catalogue(data.apps)));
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

  /** @param {StoreApp} a */
  const card = (a) => h('button', { class: 'store-card', onClick: () => openProduct(a) },
    appIcon(a),
    h('div', { class: 'store-card-text' }, h('div', { class: 'name' }, a.name), h('div', { class: 'small muted' }, a.summary), badge(a)));

  const searchBar = () => h('div', { class: 'choices filters' },
    h('button', { class: more && more.words ? 'choice on' : 'choice', onClick: () => openKeyboard({ title: 'Find any app or game', value: more ? more.words : '', maxLength: 60, onDone: (v) => { if (v.trim()) browse(v.trim(), ''); } }) }, '🔍 ', (more && more.words) || 'Search'),
    ...MORE.map(([id, name]) => h('button', { class: more && !more.words && more.category === id ? 'choice on' : 'choice', onClick: () => browse('', id) }, name)));

  /** @param {NonNullable<typeof more>} looking */
  function flathub(looking) {
    const now = (/** @type {StoreApp} */ a) => (data && data.apps.find((x) => x.id === a.id)) || a;
    return [searchBar(),
      h('div', { class: 'store-grid' }, ...looking.apps.map((a) => card(now(a)))),
      looking.busy ? h('p', { class: 'muted' }, 'Looking for apps…') : looking.apps.length ? '' : h('p', { class: 'muted' }, 'No apps found.'),
      looking.busy || looking.last ? '' : h('button', { class: 'more', onClick: () => browse(looking.words, looking.category, true) }, 'More apps')];
  }

  /** @param {StoreApp[]} apps */
  function catalogue(apps) {
    const categories = [...new Set(apps.map((a) => a.category))];
    return [
      searchBar(),
      ...categories.flatMap((category) => [
        h('div', { class: 'label store-label' }, category),
        h('div', { class: 'store-grid' }, ...apps.filter((a) => a.category === category).map(card)),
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
        else if (app.builtIn) actions.append(app.onHome ? remove('Take off Grev Home') : add('Add to Grev Home'));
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
      app.isDefaultBrowser ? h('div', { class: 'muted small-text' }, 'This is the browser the Internet tile opens. To change it, install another browser and make that the default.') : null,
      app.state === 'available' ? h('div', { class: 'muted small-text' }, 'An admin approves adding and removing apps.') : null)];
  }

  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, title, h('span', { class: 'spacer' })), body));
  load();
  return () => { stopped = true; clearTimeout(timer); };
}
