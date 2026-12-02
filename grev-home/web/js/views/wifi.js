// @ts-check
// Wi-Fi list and connect, shared by first-run setup and Settings.
import { api } from '../api.js';
import { h, toast, openKeyboard } from '../ui.js';

/** @returns {{ el: HTMLElement, cleanup: () => void }} */
export function wifiCard() {
  const status = h('p', { class: 'muted' }, 'Checking Wi-Fi…');
  const list = h('div');
  let alive = true;

  const bars = (/** @type {number} */ signal) => (signal > 75 ? '▂▄▆█' : signal > 50 ? '▂▄▆ ' : signal > 25 ? '▂▄  ' : '▂   ');

  const refreshStatus = async () => {
    try {
      const s = await api.wifiStatus();
      status.textContent = !s.available ? 'Wi-Fi is not available on this device.' : s.connected ? `Connected to ${s.ssid}` : 'Not connected';
    } catch (e) {
      status.textContent = /** @type {Error} */ (e).message;
    }
  };

  /** @param {any} network @param {string | null} password */
  const connect = async (network, password) => {
    status.textContent = `Connecting to ${network.ssid}…`;
    try {
      await api.wifiConnect(network.ssid, password);
      toast(`Connected to ${network.ssid}`);
      await refreshStatus();
      await scan();
    } catch (e) {
      toast(/** @type {Error} */ (e).message);
      await refreshStatus();
    }
  };

  const scan = async () => {
    list.replaceChildren(h('p', { class: 'muted' }, 'Looking for networks…'));
    try {
      const networks = await api.wifiNetworks();
      if (!alive) return;
      list.replaceChildren(...networks.map((/** @type {any} */ n) => h('div', { class: 'list-item' },
        h('span', { style: { fontFamily: 'monospace', width: '70px' } }, bars(n.signal)),
        h('span', { style: { flex: '1' } }, n.ssid, n.security === 'Open' ? '' : ' 🔒'),
        n.inUse ? h('span', { class: 'muted' }, 'Connected') : h('button', { onClick: () => n.security === 'Open'
          ? connect(n, null)
          : openKeyboard({ title: `Password for ${n.ssid}`, password: true, maxLength: 63, onDone: (pw) => connect(n, pw) }) }, 'Connect'))));
      if (!networks.length) list.replaceChildren(h('p', { class: 'muted' }, 'No networks found.'));
    } catch (e) {
      list.replaceChildren(h('p', { class: 'muted' }, /** @type {Error} */ (e).message));
    }
  };

  refreshStatus();
  scan();
  const el = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
    h('div', { class: 'row' }, status, h('span', { class: 'spacer' }), h('button', { onClick: scan }, 'Scan again')),
    list);
  return { el, cleanup: () => { alive = false; } };
}
