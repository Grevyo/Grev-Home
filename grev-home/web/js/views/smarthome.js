// @ts-check
// Smart home: lights, plugs, heating, blinds, scenes and locks, through the family's Home Assistant. Home Assistant
// already talks to Zigbee, Z-Wave, MQTT, Matter, Hue and hundreds more, so Grev Home only has to talk to it.
import { api } from '../api.js';
import { h, toast, textField } from '../ui.js';
import { go } from '../main.js';
import { adminApproval } from '../admin.js';
import { onServer } from './connections.js';

/**
 * @typedef {{ entityId: string, domain: string, name: string, state: string, brightness: number | null, temperature: number | null,
 *   target: number | null, unit: string | null, favourite: boolean, actions: string[] }} Device
 */

export const ICONS = /** @type {Record<string, string>} */ ({
  light: '💡', switch: '🔌', fan: '🌀', input_boolean: '🔘', cover: '🪟', climate: '🌡️', scene: '🎬', script: '📜', button: '🔲',
  media_player: '🔊', lock: '🔒', sensor: '📈', binary_sensor: '🚪',
});
const GROUPS = [['light', 'Lights'], ['switch', 'Plugs and switches'], ['climate', 'Heating'], ['cover', 'Blinds and doors'], ['fan', 'Fans'],
  ['scene', 'Scenes'], ['script', 'Scripts'], ['media_player', 'Speakers and TVs'], ['lock', 'Locks'], ['input_boolean', 'Helpers'], ['button', 'Buttons'],
  ['binary_sensor', 'Sensors'], ['sensor', 'Readings']];

/** @param {HTMLElement} root */
export function renderSmartHome(root) {
  /** @type {Device[]} */
  let devices = [];
  let view = 'favourites';
  let editing = false;
  const body = h('div', { class: 'organiser-body' }, h('p', { class: 'muted' }, 'Loading…'));
  const tabs = h('div', { class: 'segmented' });
  let timer = 0;

  async function load() {
    try {
      const data = await api.smartHomeDevices();
      if (data.error) { body.replaceChildren(notConnected(data.error)); tabs.replaceChildren(); return; }
      devices = data.devices;
      if (view === 'favourites' && !devices.some((d) => d.favourite)) view = 'all';
      paint();
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  /** @param {string} message */
  function notConnected(message) {
    return h('div', { class: 'locked-panel' }, h('div', { class: 'icon' }, '🏠'), h('h2', null, 'Connect your smart home'),
      h('p', { class: 'muted' }, message),
      h('p', { class: 'muted' }, 'Grev Home works with Home Assistant, which already controls Zigbee, Z-Wave, MQTT, Matter, Hue, Tuya, Sonos and many more.'),
      h('button', { class: 'primary', onClick: () => go('settings') }, 'Open Settings'));
  }

  function paint() {
    const tab = (/** @type {string} */ id, /** @type {string} */ label) => h('button', { class: view === id ? 'active' : '', onClick: () => { view = id; paint(); } }, label);
    tabs.replaceChildren(tab('favourites', '⭐ Favourites'), tab('all', 'Everything'));
    const shown = view === 'favourites' && !editing ? devices.filter((d) => d.favourite) : devices;
    const groups = GROUPS.map(([domain, label]) => ({ label, list: shown.filter((d) => d.domain === domain) })).filter((g) => g.list.length);
    if (view === 'favourites' && !editing && shown.length) { body.replaceChildren(h('div', { class: 'device-grid' }, ...shown.map(card))); return; }
    body.replaceChildren(...(groups.length ? groups.flatMap((g) => [h('h3', { class: 'device-group' }, g.label), h('div', { class: 'device-grid' }, ...g.list.map(card))])
      : [h('p', { class: 'muted empty' }, 'No favourites yet. Tap "Choose favourites" to pick the devices you use most.')]));
  }

  /** @param {Device} d */
  function card(d) {
    const on = ['on', 'open', 'playing', 'heat', 'cool', 'auto', 'unlocked'].includes(d.state);
    const act = async (/** @type {string} */ action, /** @type {number | null} */ value = null) => {
      /** @type {{ adminGrevId: string, adminPin: string | null } | null} */
      let approval = null;
      if (action === 'unlock') { approval = await adminApproval(); if (!approval) return; }
      try {
        await api.smartHomeAction(d.entityId, action, value, approval);
        setTimeout(load, 700);
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    };
    /** @type {(HTMLElement | null)[]} */
    const controls = [];
    if (editing) {
      controls.push(h('button', { class: d.favourite ? 'choice on' : 'choice', onClick: async () => {
        const ids = devices.filter((x) => (x.entityId === d.entityId ? !x.favourite : x.favourite)).map((x) => x.entityId);
        await api.smartHomeFavourites(ids); d.favourite = !d.favourite; paint();
      } }, d.favourite ? '⭐ Favourite' : '☆ Add'));
    } else if (d.domain === 'light') {
      const slider = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: '0', max: '100', step: '5', value: String(on ? d.brightness ?? 100 : 0), class: 'slider' }));
      slider.addEventListener('change', () => act('brightness', Number(slider.value)));
      controls.push(slider);
    } else if (d.domain === 'climate') {
      const target = d.target ?? 20;
      controls.push(h('div', { class: 'stepper' }, h('button', { onClick: () => act('temperature', target - 0.5) }, '−'),
        h('span', { class: 'qty' }, `${target}°`), h('button', { onClick: () => act('temperature', target + 0.5) }, '+')));
    } else if (d.domain === 'cover') {
      controls.push(h('div', { class: 'row' }, h('button', { onClick: () => act('open_cover') }, '▲'), h('button', { onClick: () => act('stop_cover') }, '■'), h('button', { onClick: () => act('close_cover') }, '▼')));
    } else if (d.domain === 'media_player') {
      controls.push(h('div', { class: 'row' }, h('button', { onClick: () => act('volume_down') }, '🔉'), h('button', { onClick: () => act('media_play_pause') }, '⏯'), h('button', { onClick: () => act('volume_up') }, '🔊')));
    } else if (d.domain === 'lock') {
      controls.push(h('button', { class: on ? 'primary' : '', onClick: () => act(on ? 'lock' : 'unlock') }, on ? 'Lock' : 'Unlock'));
    } else if (d.domain === 'scene' || d.domain === 'script') {
      controls.push(h('button', { class: 'primary', onClick: () => act('turn_on') }, 'Run'));
    } else if (d.domain === 'button') {
      controls.push(h('button', { class: 'primary', onClick: () => act('press') }, 'Press'));
    }
    const toggles = d.actions.includes('toggle') && !editing;
    const reading = d.domain === 'sensor' ? `${d.temperature ?? d.state}${d.unit ? ` ${d.unit}` : ''}`
      : d.domain === 'climate' ? `${d.temperature ?? '–'}° now · ${d.state}`
      : d.domain === 'light' && on && d.brightness !== null ? `On · ${d.brightness}%` : stateName(d.state);
    return h('div', { class: on ? 'device-card on' : 'device-card' },
      h(toggles ? 'button' : 'div', { class: 'device-top', onClick: toggles ? () => act('toggle') : undefined },
        h('span', { class: 'icon' }, ICONS[d.domain] || '🏠'),
        h('div', null, h('div', { class: 'medium' }, d.name), h('div', { class: 'small' }, reading))),
      ...controls);
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      h('span', { class: 'title' }, '💡 Smart home'),
      h('span', { class: 'spacer' }),
      h('button', { onClick: () => { editing = !editing; paint(); } }, '⭐ Choose favourites'),
      h('button', { onClick: load }, '↻')),
    tabs, body));
  load();
  timer = setInterval(load, 15000);
  return () => clearInterval(timer);
}

/** @param {string} s */
function stateName(s) {
  return ({ on: 'On', off: 'Off', open: 'Open', closed: 'Closed', locked: 'Locked', unlocked: 'Unlocked', playing: 'Playing', paused: 'Paused',
    idle: 'Idle', unavailable: 'Not reachable', unknown: '–', scening: '' })[s] ?? s;
}

/** Settings → Smart home. @param {HTMLElement} card */
export async function smartHomeSettings(card) {
  /** @type {{ connected: boolean, url: string | null, hasToken: boolean }} */
  let saved = { connected: false, url: null, hasToken: false };
  try { saved = await api.smartHome(); } catch (e) { toast(/** @type {Error} */ (e).message); }
  let url = saved.url || onServer.smarthome || '';
  let username = '', password = '', token = '';
  let withToken = false;
  let problem = '';
  let busy = false;
  const paint = () => {
    card.replaceChildren(
      h('h2', null, 'Smart home'),
      saved.connected
        ? h('p', { class: 'ok-text' }, `✓ Connected to Home Assistant at ${saved.url}. Your shared lists are kept the same in both.`)
        : h('p', { class: 'muted' }, 'Control your lights, plugs, heating, blinds and scenes through Home Assistant. Once it’s running (on your ZimaOS server, for example) and you’ve made your account there, sign in with that account here.'),
      h('label', null, 'Home Assistant address'),
      textField({ value: url, placeholder: 'e.g. 192.168.1.20 or zimaos.local', maxLength: 200, onChange: (v) => { url = v.trim(); } }).el,
      h('div', { class: 'choices' }, ...['zimaos.local', 'homeassistant.local'].map((ex) => h('button', { class: 'choice', onClick: () => { url = ex; paint(); } }, ex))),
      ...(withToken ? [
        h('label', null, 'Access token'),
        textField({ value: token, password: true, placeholder: 'From Home Assistant: your profile → Security', maxLength: 400, onChange: (v) => { token = v.trim(); } }).el,
      ] : [
        h('label', null, 'Home Assistant username'),
        textField({ value: username, placeholder: saved.connected ? 'Only to sign in again' : 'Username', maxLength: 100, onChange: (v) => { username = v.trim(); } }).el,
        h('label', null, 'Password'),
        textField({ value: password, password: true, placeholder: 'Used once, and not kept', maxLength: 200, onChange: (v) => { password = v; } }).el,
      ]),
      h('p', { class: 'error-text' }, problem),
      h('div', { class: 'row' },
        h('button', { class: 'primary', disabled: busy, onClick: save }, busy ? 'Connecting…' : saved.connected ? 'Save' : 'Connect'),
        h('button', { onClick: () => { withToken = !withToken; paint(); } }, withToken ? 'Use a password' : 'Use an access token'),
        saved.connected ? h('button', { class: 'danger', onClick: remove }, 'Disconnect') : null));
  };
  async function save() {
    const approval = await adminApproval();
    if (!approval) return;
    busy = true; problem = ''; paint();
    try {
      const r = await api.saveSmartHome(withToken ? { url, token } : { url, username, password }, approval);
      saved = r; url = r.url; token = ''; username = ''; password = '';
      problem = r.problem || '';
      if (!r.problem) toast(`Connected to ${r.location}`);
    } catch (e) { problem = /** @type {Error} */ (e).message; }
    busy = false; paint();
  }
  async function remove() {
    const approval = await adminApproval();
    if (!approval) return;
    try { await api.removeSmartHome(approval); saved = { connected: false, url: null, hasToken: false }; url = ''; problem = ''; toast('Smart home disconnected'); paint(); } catch (e) { toast(/** @type {Error} */ (e).message); }
  }
  paint();
}
