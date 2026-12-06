// @ts-check
// Settings → Sound, Bluetooth and Power.
import { api } from '../api.js';
import { h, toast } from '../ui.js';
import { touchSounds, setTouchSounds } from '../feel.js';

/**
 * @typedef {{ id: string, name: string, room: string, online: boolean }} SoundOutDot
 * @typedef {{ dot: string | null, auto: boolean, sending: boolean, dots: SoundOutDot[] }} SoundOut
 * @typedef {{ width: number, height: number, refresh: number }} ScreenMode
 * @typedef {{ current: ScreenMode | null, modes: ScreenMode[], trying: boolean }} ScreenInfo
 */

/** Resolution and refresh rate. @returns {HTMLElement} */
export function screenCard() {
  const body = h('div', { class: 'editor' }, h('p', { class: 'muted' }, 'Checking the screen…'));
  const size = (/** @type {ScreenMode} */ m) => `${m.width} × ${m.height}`;

  /** @param {ScreenInfo} info */
  const paint = ({ current, modes }) => {
    if (!current || !modes.length) { body.replaceChildren(h('p', { class: 'muted' }, 'This screen can’t be changed here.')); return; }
    const sizes = modes.filter((m, i) => modes.findIndex((x) => size(x) === size(m)) === i);
    const rates = modes.filter((m) => size(m) === size(current));
    /** @param {string} label @param {ScreenMode} mode @param {boolean} on */
    const choice = (label, mode, on) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { if (!on) attempt(mode); } }, label);
    body.replaceChildren(
      h('label', null, 'Resolution'),
      h('div', { class: 'choices' }, ...sizes.map((m) => choice(size(m), m, size(m) === size(current)))),
      h('p', { class: 'muted small-text' }, 'A lower resolution makes everything bigger.'),
      h('label', null, 'Refresh rate'),
      h('div', { class: 'choices' }, ...(rates.length ? rates : [current]).map((m) => choice(`${Math.round(m.refresh * 100) / 100} Hz`, m, m.refresh === current.refresh))));
  };
  const load = () => api.screen().then(paint).catch((e) => { body.replaceChildren(h('p', { class: 'muted' }, e.message)); });

  /** Shows the mode, and asks. The agent puts the old one back if nobody answers. @param {ScreenMode} mode */
  const attempt = async (mode) => {
    try { await api.tryScreen(mode); } catch (e) { toast(/** @type {Error} */ (e).message); return; }
    let left = 15;
    const count = h('p', { class: 'muted' });
    const tick = () => { count.textContent = `It goes back by itself in ${left} seconds.`; if (left-- <= 0) end(api.screenBack); };
    const layer = h('div', { class: 'assistant-layer centre' }, h('div', { class: 'sheet' },
      h('h2', null, 'Does the screen look right?'), count,
      h('div', { class: 'row' }, h('button', { onClick: () => end(api.screenBack) }, 'Go back'), h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: () => end(api.keepScreen) }, 'Keep it'))));
    const timer = setInterval(tick, 1000);
    /** @param {() => Promise<any>} answer */
    const end = async (answer) => {
      clearInterval(timer);
      layer.remove();
      try { await answer(); } catch (e) { toast(/** @type {Error} */ (e).message); }
      setTimeout(load, 1500); // once the kiosk has changed it
    };
    tick();
    document.body.append(layer);
  };
  load();
  return h('div', { class: 'card' }, h('h2', null, 'Screen'), body);
}

/** @returns {HTMLElement} */
export function brightnessCard() {
  const slider = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: '5', max: '100', step: '1', 'aria-label': 'Brightness' }));
  const label = h('span', { class: 'muted' }, '…');
  api.brightness().then((b) => {
    slider.value = String(b.percent);
    label.textContent = b.available ? `${b.percent}%` : 'Brightness control is not available on this device.';
    slider.disabled = !b.available;
  }).catch((e) => { label.textContent = e.message; });
  let pending = 0;
  slider.addEventListener('input', () => {
    label.textContent = `${slider.value}%`;
    clearTimeout(pending);
    pending = setTimeout(() => api.setBrightness(Number(slider.value)).catch((e) => toast(e.message)), 120);
  });
  return h('div', { class: 'card' }, h('h2', null, 'Brightness'), slider, label);
}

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
  const microphone = h('p', { class: 'muted small-text' });
  const save = () => api.setSound(Number(slider.value), muted).catch((e) => toast(e.message));
  let pending = 0;
  slider.addEventListener('input', () => { muted = false; paint(); clearTimeout(pending); pending = setTimeout(save, 120); });
  paint();
  api.sound().then((s) => {
    slider.value = String(s.volume); muted = s.muted; paint();
    if (!s.available) label.textContent = 'No speaker was found yet.';
    microphone.textContent = s.microphone ? 'The microphone is ready.' : 'No microphone was found yet.';
  }).catch((e) => { label.textContent = e.message; });
  return h('div', { class: 'card' }, h('h2', null, 'Volume'), slider, h('div', { class: 'row' }, label, h('span', { class: 'spacer' }), mute),
    h('p', { class: 'muted small-text' }, 'For everything: Grev Home, radio, videos and apps.'), microphone, soundOutChoice());
}

/** Where the sound comes out: the tablet, or a Dot. Only there once a Dot can play it. @returns {HTMLElement} */
function soundOutChoice() {
  const box = h('div');
  /** @param {SoundOut} out */
  const paint = (out) => {
    if (!out.dots.length) { box.replaceChildren(); return; }
    const pick = (/** @type {string | null} */ dot) => api.setSoundOut(dot).then(paint).catch((e) => toast(e.message));
    const on = out.dots.find((d) => d.id === out.dot);
    box.replaceChildren(
      h('h3', null, 'Sound comes out of'),
      h('div', { class: 'choices' },
        h('button', { class: out.dot ? 'choice' : 'choice on', onClick: () => pick(null) }, 'This tablet'),
        ...out.dots.map((d) => h('button', { class: out.dot === d.id ? 'choice on' : 'choice', disabled: !d.online && out.dot !== d.id, onClick: () => pick(d.id) },
          d.online ? d.name : `${d.name} (off)`))),
      h('p', { class: 'muted small-text' }, on
        ? `${out.sending ? 'Playing through' : 'Connecting to'} ${on.name}.${out.auto ? ' It comes back to the tablet when nothing’s played for 10 minutes.' : ''}`
        : 'A song or video asked for on a Dot plays through that Dot by itself.'));
  };
  api.soundOut().then(paint).catch(() => {});
  return box;
}

/** The light sounds when the screen is used. Kept on this screen. @returns {HTMLElement} */
export function touchSoundsCard() {
  const choices = h('div', { class: 'choices' });
  const paint = () => choices.replaceChildren(...(/** @type {['off' | 'soft' | 'normal', string][]} */ ([['off', 'Off'], ['soft', 'Soft'], ['normal', 'Clearer']]))
    .map(([v, label]) => h('button', { class: touchSounds() === v ? 'choice on' : 'choice', onClick: () => { setTouchSounds(v); paint(); } }, label)));
  paint();
  return h('div', { class: 'card' }, h('h2', null, 'Touch sounds'), choices,
    h('p', { class: 'muted small-text' }, 'A soft tick when you tap, a little note when a panel opens or minimises, and when a PIN is right or wrong.'));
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

/** Performance, Normal or Cooler: how quickly the processor speeds up. @returns {HTMLElement} */
export function coolingCard() {
  const card = h('div', { class: 'card' }, h('h2', null, 'Speed and heat'));
  /** @param {{ available: boolean, mode: string, resting: boolean }} c */
  const paint = (c) => card.replaceChildren(h('h2', null, 'Speed and heat'),
    c.available ? h('div', { class: 'choices' }, ...[['fast', 'Performance'], ['normal', 'Normal'], ['cool', 'Cooler']].map(([mode, name]) =>
      h('button', { class: c.mode === mode ? 'choice on' : 'choice', onClick: async () => {
        try { paint(await api.setCooling(/** @type {'normal' | 'cool' | 'fast'} */ (mode))); } catch (e) { toast(/** @type {Error} */ (e).message); }
      } }, name))) : '',
    c.resting ? h('p', null, '🔋 The battery is low, so it’s running as Normal until it’s charging.') : '',
    h('p', { class: 'muted small-text' }, c.available ? 'Performance is the quickest to respond, but the tablet runs warmer and the battery runs down faster; it goes back to Normal by itself while the battery is low. Cooler keeps the tablet cooler and its battery lasting longer, but it feels a little slower to respond.' : 'This device can’t change this.'));
  api.cooling().then(paint).catch((e) => { card.append(h('p', { class: 'muted' }, e.message)); });
  return card;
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
