// @ts-check
// Wi-Fi list and connect, shared by first-run setup and Settings.
import { api } from '../api.js';
import { h, toast, openKeyboard } from '../ui.js';

/** @returns {{ el: HTMLElement, cleanup: () => void }} */
export function wifiCard() {
  const status = h('p', { class: 'muted' }, 'Checking Wi-Fi…');
  const detail = h('p', { class: 'muted small-text' });
  const actions = h('div', { class: 'row' });
  const list = h('div');
  let alive = true;

  const bars = (/** @type {number} */ signal) => (signal > 75 ? '▂▄▆█' : signal > 50 ? '▂▄▆ ' : signal > 25 ? '▂▄  ' : '▂   ');

  const refreshStatus = async () => {
    try {
      const s = await api.wifiStatus();
      const online = s.internet === 'full';
      status.textContent = !s.available ? 'Wi-Fi is not available on this device.'
        : s.state === 'connecting' ? `Connecting to ${s.ssid || 'Wi-Fi'}…`
        : s.connected ? `Connected to ${s.ssid}` : 'Not connected';
      status.className = s.connected && !online && !s.wired ? 'error-text' : 'muted';
      detail.textContent = [
        s.connected ? (s.address ? `Address ${s.address}` : 'No address from the router yet') : null,
        s.wired ? 'Network cable connected' : null,
        online ? 'Internet working' : s.internet === 'portal' ? 'This network wants you to sign in on a web page'
          : (s.connected || s.wired) && (s.internet === 'none' || s.internet === 'limited') ? 'No internet on this network'
          : null,
      ].filter(Boolean).join(' · ');
      actions.replaceChildren(...(s.connected ? [
        h('button', { class: 'small', onClick: () => act(() => api.wifiDisconnect(), 'Disconnected') }, 'Disconnect'),
        h('button', { class: 'small danger', onClick: () => act(() => api.wifiForget(s.ssid), `Forgot ${s.ssid}`) }, 'Forget network'),
      ] : []));
    } catch (e) {
      status.textContent = /** @type {Error} */ (e).message;
    }
  };

  /** @param {() => Promise<any>} call @param {string} done */
  const act = async (call, done) => {
    try { await call(); toast(done); } catch (e) { toast(/** @type {Error} */ (e).message); }
    await refreshStatus();
    await scan();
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
    h('div', { class: 'row' }, h('div', null, status, detail), h('span', { class: 'spacer' }), actions, h('button', { onClick: scan }, 'Scan again')),
    list);
  return { el, cleanup: () => { alive = false; } };
}
