// @ts-check
// Settings → Sound, Bluetooth and Power.
import { api } from '../api.js';
import { h, toast } from '../ui.js';

/** @returns {HTMLElement} */
export function soundCard() {
  const slider = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: '0', max: '100', step: '1', 'aria-label': 'Volume' }));
  const label = h('span', { class: 'muted' }, '…');
  let muted = false;
  const mute = h('button', { onClick: () => { muted = !muted; paint(); save(); } });
  const paint = () => {
    label.textContent = muted ? 'Muted' : `${slider.value}%`;
    mute.textContent = muted ? '🔊 Unmute' : '🔇 Mute';
  };
  const save = () => api.setSound(Number(slider.value), muted).catch((e) => toast(e.message));
  let pending = 0;
  slider.addEventListener('input', () => { muted = false; paint(); clearTimeout(pending); pending = setTimeout(save, 120); });
  paint();
  api.sound().then((s) => {
    slider.value = String(s.volume); muted = s.muted; paint();
    if (!s.available) label.textContent = 'No speaker was found yet.';
  }).catch((e) => { label.textContent = e.message; });
  return h('div', { class: 'card' }, h('h2', null, 'Volume'), slider, h('div', { class: 'row' }, label, h('span', { class: 'spacer' }), mute),
    h('p', { class: 'muted small-text' }, 'For everything: Grev Home, radio, videos and apps.'));
}

/** @returns {HTMLElement} */
export function bluetoothCard() {
  const status = h('p', { class: 'muted' }, 'Checking Bluetooth…');
  const buttons = h('div', { class: 'row' });
  const list = h('div');
  let busy = false;

  /** @param {{ available: boolean, on: boolean, devices: any[] }} s */
  const paint = (s) => {
    if (!s.available) { status.textContent = 'Bluetooth is not available on this device.'; buttons.replaceChildren(); list.replaceChildren(); return; }
    status.textContent = s.on ? 'Put your speaker or headphones in pairing mode, then scan.' : 'Bluetooth is off.';
    buttons.replaceChildren(
      h('button', { onClick: () => act(s.on ? 'off' : 'on', null, s.on ? 'Turning off…' : 'Turning on…') }, s.on ? 'Turn off' : 'Turn on'),
      h('button', { class: 'primary', onClick: () => act('scan', null, 'Looking for devices…') }, 'Scan'));
    list.replaceChildren(...(s.on ? s.devices : []).map((d) => h('div', { class: 'list-item' },
      h('span', null, d.icon.startsWith('audio') ? '🔊' : d.icon.startsWith('input') ? '⌨️' : d.icon === 'phone' ? '📱' : '📶'),
      h('span', { style: { flex: '1' } }, d.name, d.connected ? h('span', { class: 'muted' }, '  · connected') : ''),
      d.connected ? h('button', { onClick: () => act('disconnect', d.address, `Disconnecting ${d.name}…`) }, 'Disconnect')
        : h('button', { onClick: () => act('connect', d.address, `Connecting ${d.name}…`) }, 'Connect'),
      d.paired ? h('button', { class: 'danger', onClick: () => act('forget', d.address, `Forgetting ${d.name}…`) }, 'Forget') : null)));
  };

  /** @param {string} action @param {string | null} address @param {string} doing */
  const act = async (action, address, doing) => {
    if (busy) return;
    busy = true;
    status.textContent = doing;
    try { paint(await api.bluetoothAction(action, address)); }
    catch (e) { toast(/** @type {Error} */ (e).message); await load(); }
    busy = false;
  };
  const load = () => api.bluetooth().then(paint).catch((e) => { status.textContent = e.message; });
  load();
  return h('div', { class: 'card' }, h('h2', null, 'Bluetooth'), status, buttons, list);
}

/** @returns {HTMLElement} */
export function powerCard() {
  /** Needs a second tap, so nobody turns the screen off by accident. @param {'restart' | 'off'} action @param {string} label @param {string} doing */
  const button = (action, label, doing) => {
    let sure = false;
    const el = h('button', { class: action === 'off' ? 'danger' : '', onClick: async () => {
      if (!sure) {
        sure = true; el.textContent = 'Tap again to ' + label.toLowerCase();
        setTimeout(() => { sure = false; el.textContent = label; }, 4000);
        return;
      }
      try { await api.power(action); toast(doing); } catch (e) { toast(/** @type {Error} */ (e).message); }
    } }, label);
    return el;
  };
  return h('div', { class: 'card' }, h('h2', null, 'Power'),
    h('div', { class: 'row' }, button('restart', 'Restart', 'Restarting…'), button('off', 'Shut down', 'Shutting down…')),
    h('p', { class: 'muted small-text' }, 'To turn it back on, press the power button.'));
}
