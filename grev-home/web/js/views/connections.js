// @ts-check
// Settings → Connections: the family's ZimaOS server, and what Grev Home can use on it (Home Assistant, the local AI,
// Immich and its drives).
import { api } from '../api.js';
import { h, toast, textField } from '../ui.js';
import { go } from '../main.js';
import { adminApproval } from '../admin.js';
import { sizeText } from './files.js';

/** Where the server has each of these, to fill in their own settings. @type {{ smarthome?: string, ai?: string, photos?: string }} */
export const onServer = {};

/** Seeing and controlling this screen from a computer. */
export function remoteCard() {
  const card = h('div', { class: 'card connections' });
  /** @param {{ on: boolean, address: string | null, username: string, password: string | null }} r */
  const paint = (r) => card.replaceChildren(h('h2', null, '🖱️ Remote control'),
    h('p', { class: 'muted' }, r.on ? 'On your computer, open a VNC viewer, like UltraVNC or TigerVNC, and connect to:' : 'See and control this screen from a computer at home, with a VNC viewer like UltraVNC.'),
    ...(r.on ? [['Address', r.address || 'This screen isn’t connected'], ['Username', r.username], ['Password', r.password || '••••••••••']] : []).map(([name, value]) =>
      h('div', { class: 'list-item' }, h('span', { class: 'text' }, h('small', null, name), value))),
    h('div', { class: 'row' },
      r.on && !r.password ? h('button', { onClick: () => change(true) }, 'Show the password') : '',
      h('button', { class: r.on ? 'danger' : 'primary', onClick: () => change(!r.on) }, r.on ? 'Turn off' : 'Turn on')));
  /** @param {boolean} on */
  const change = async (on) => {
    const approval = await adminApproval();
    if (!approval) return;
    try { paint(await api.setRemote(on, approval)); } catch (e) { toast(/** @type {Error} */ (e).message); }
  };
  api.remote().then(paint).catch((e) => { card.replaceChildren(h('p', { class: 'muted' }, e.message)); });
  return card;
}

export function connectionsCard() {
  const card = h('div', { class: 'card connections' }, h('p', { class: 'muted' }, 'Loading…'));
  let url = '', username = '', password = '', problem = '';
  let busy = false;
  /** @type {{ connected: boolean, url: string | null, problem: string | null, apps: { name: string, use: 'smarthome' | 'ai' | 'photos' | null, url: string, running: boolean }[], drives: { name: string, path: string, size: number, used: number }[] }} */
  let server = { connected: false, url: null, problem: null, apps: [], drives: [] };
  /** Which of these are connected already. */
  let done = { smarthome: false, ai: false, photos: false };

  async function load() {
    try {
      const [s, home, ai, photos] = await Promise.all([api.server(), api.smartHome(), api.ai(), api.photoSettings()]);
      server = s;
      done = { smarthome: home.connected, ai: !!ai.connection, photos: photos.connected };
      url = s.url || url || 'zimaos.local';
    } catch (e) { toast(/** @type {Error} */ (e).message); }
    paint();
  }

  /** @param {'smarthome' | 'ai' | 'photos'} use @param {string} icon @param {string} name @param {string} about */
  function thing(use, icon, name, about) {
    const app = server.apps.find((a) => a.use === use && a.url) || server.apps.find((a) => a.use === use);
    if (!app && use === 'photos') return '';
    const text = done[use] ? '✓ Connected' : app ? (app.running ? `${app.name} is on your server` : `${app.name} is on your server, but it isn’t running`) : about;
    return h('div', { class: 'list-item' }, h('span', { class: 'icon' }, icon), h('span', { class: 'text' }, name, h('small', null, text)),
      h('button', { class: done[use] ? '' : 'primary', onClick: () => {
        // The AI is looked for across the whole server, so it only needs the server's address.
        onServer[use] = use === 'ai' ? new URL(/** @type {string} */ (server.url)).hostname : app ? app.url : new URL(/** @type {string} */ (server.url)).hostname;
        go('settings', use);
      } }, done[use] ? 'Settings' : 'Connect'));
  }

  function paint() {
    if (!server.connected) {
      card.replaceChildren(h('h2', null, '🖥️ ZimaOS server'),
        h('p', { class: 'muted' }, 'Sign in with the username and password you use on your ZimaOS page. Grev Home then finds Home Assistant and your local AI on it, and shows its storage in Files.'),
        h('label', null, 'Address'), textField({ value: url, placeholder: 'e.g. zimaos.local or 192.168.1.20', maxLength: 200, onChange: (v) => { url = v.trim(); } }).el,
        h('label', null, 'ZimaOS username'), textField({ value: username, placeholder: 'Username', maxLength: 100, onChange: (v) => { username = v.trim(); } }).el,
        h('label', null, 'Password'), textField({ value: password, password: true, placeholder: 'Used once, and not kept', maxLength: 200, onChange: (v) => { password = v; } }).el,
        h('p', { class: 'error-text' }, problem),
        h('div', { class: 'row' }, h('button', { class: 'primary', disabled: busy, onClick: connect }, busy ? 'Connecting…' : 'Connect')));
      return;
    }
    card.replaceChildren(h('h2', null, '🖥️ ZimaOS server'),
      server.problem ? h('p', { class: 'error-text' }, server.problem) : h('p', { class: 'ok-text' }, `✓ Connected to ${server.url}`),
      thing('smarthome', '💡', 'Home Assistant', 'Not found. Install it from the ZimaOS App Store.'),
      thing('ai', '✨', 'Local AI', 'Look for your AI on the server'),
      thing('photos', '🖼️', 'Immich', ''),
      ...server.drives.map((d) => h('div', { class: 'list-item' }, h('span', { class: 'icon' }, '🗄️'),
        h('span', { class: 'text' }, d.name, h('small', null, d.size ? `${sizeText(Math.max(0, d.size - d.used))} free of ${sizeText(d.size)}` : 'Storage')),
        h('button', { onClick: () => go('files', `server:${d.path}`) }, 'Open'))),
      h('div', { class: 'row' },
        h('button', { onClick: load }, '↻ Refresh'),
        h('button', { onClick: () => { server = { ...server, connected: false }; problem = ''; paint(); } }, 'Sign in again'),
        h('button', { class: 'danger', onClick: remove }, 'Disconnect')));
  }

  async function connect() {
    const approval = await adminApproval();
    if (!approval) return;
    busy = true; problem = ''; paint();
    try {
      await api.connectServer({ url, username, password }, approval);
      username = ''; password = '';
      toast('Connected to your ZimaOS server');
      busy = false;
      await load();
      return;
    } catch (e) { problem = /** @type {Error} */ (e).message; }
    busy = false; paint();
  }

  async function remove() {
    const approval = await adminApproval();
    if (!approval) return;
    try { await api.removeServer(approval); toast('Server disconnected'); } catch (e) { toast(/** @type {Error} */ (e).message); }
    load();
  }

  load();
  return card;
}
