// @ts-check
// The Admin tab, for admins only: how the device is doing, the heat manager, what's running, and the family's people
// and roles (which used to be in Settings).
import { api } from '../api.js';
import { h, toast, dateText, formatTime } from '../ui.js';
import { state } from '../main.js';
import { adminPeople } from './settings.js';
import { coolingCard } from './device-settings.js';
import { appIcon, closeApp } from '../apps.js';

/** @param {HTMLElement} root */
export function renderAdmin(root) {
  const sections = [
    ['health', '🩺  Device health'],
    ['heat', '🌡️  Heat manager'],
    ['tasks', '📋  Tasks'],
    ['people', '👪  People'],
  ];
  let current = sections.some(([id]) => id === state.part) ? state.part : 'health';
  /** @type {(() => void) | null} */
  let paneCleanup = null;
  const nav = h('nav');
  const pane = h('div', { class: 'pane' });

  const show = () => {
    if (paneCleanup) { paneCleanup(); paneCleanup = null; }
    nav.replaceChildren(...sections.map(([id, label]) =>
      h('button', { class: id === current ? 'active' : '', onClick: () => { current = state.part = id; show(); } }, label)));
    pane.replaceChildren(...renderPane(current));
  };

  /**
   * Fills the pane from the agent now and every few seconds while it's open.
   * @param {() => Promise<any>} load @param {(data: any, again: () => void) => HTMLElement[]} cards @param {number} seconds
   */
  const live = (load, cards, seconds) => {
    const box = h('div', { class: 'health' }, h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Loading…')));
    let stopped = false;
    /** @returns {void} */
    const paint = () => { load().then((d) => { if (!stopped) box.replaceChildren(...cards(d, paint)); })
      .catch((e) => { if (!stopped) box.replaceChildren(h('div', { class: 'card' }, h('p', { class: 'muted' }, e.message))); }); };
    paint();
    const timer = setInterval(paint, seconds * 1000);
    paneCleanup = () => { stopped = true; clearInterval(timer); };
    return box;
  };

  /** @param {string} id @returns {HTMLElement[]} */
  function renderPane(id) {
    switch (id) {
      case 'health': return [live(api.deviceHealth, healthCards, 10)];
      case 'heat': return [live(api.heat, heatCards, 10), coolingCard()];
      case 'tasks': return [live(() => Promise.all([api.tasks(), api.store().catch(() => null)]), ([t, store], again) => taskCards(t, store, again), 3)];
      case 'people': return adminPeople(show);
      default: return [];
    }
  }

  if (!state.member || !state.member.isAdmin) {
    root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, h('span', { class: 'title' }, '🛡️ Admin')),
      h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Unlock as an admin to see this.'))));
    return;
  }
  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, '🛡️ Admin')),
    h('div', { class: 'settings' }, nav, pane)));
  show();
  return () => { if (paneCleanup) paneCleanup(); };
}

/** "3.2 GB". @param {number} bytes */
const size = (bytes) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
/** "2.6 GHz" or "650 MHz". @param {number} mhz */
const speed = (mhz) => mhz >= 1000 ? `${(mhz / 1000).toFixed(1)} GHz` : `${mhz} MHz`;
/** Processor heat. @param {number} c */
const heat = (c) => (c >= 85 ? 'bad' : c >= 70 ? 'warm' : 'good');
/** Case heat: what a hand feels. @param {number} c */
const caseHeat = (c) => (c >= 50 ? 'bad' : c >= 45 ? 'warm' : 'good');
/** @param {string} label @param {number} percent @param {string} tone */
const bar = (label, percent, tone) => h('div', { class: 'health-bar' }, h('span', null, label),
  h('div', { class: 'track' }, h('div', { class: `fill ${tone}`, style: { width: `${Math.max(2, Math.min(100, percent))}%` } })));
/** @param {[string, string][]} rows */
const kv = (rows) => h('div', { class: 'kv' }, ...rows.flatMap(([k, v]) => [h('span', null, k), h('span', null, v)]));
/** A figure at the top of a page. @param {string} label @param {string} value @param {string} [note] @param {string} [tone] */
const tile = (label, value, note = '', tone = '') => h('div', { class: 'stat-tile card' },
  h('span', { class: 'muted small-text' }, label), h('b', { class: tone }, value), note ? h('span', { class: 'muted small-text' }, note) : '');

/** Sensor names the kernel gives, for people. Board sensors repeat, so only the warmest is shown. @param {{ name: string, celsius: number }[]} list */
function sensors(list) {
  /** @type {Map<string, number>} */
  const named = new Map();
  for (const t of list) {
    const name = /^SEN(\d+)$/.test(t.name) ? `Case ${t.name.slice(3)}` : t.name;
    named.set(name, Math.max(named.get(name) ?? -100, t.celsius));
  }
  return [...named].map(([name, c]) => /** @type {[string, string]} */ ([name, `${Math.round(c)}°C`]));
}

/**
 * Admin → Device health: figures for now at the top, then anything worth a look, the battery, every temperature,
 * storage and memory, and how it last stopped.
 * @param {any} d the agent's /api/system/health
 */
function healthCards(d) {
  const n = d.now;
  const when = (/** @type {string} */ at) => `${dateText(new Date(at), { weekday: 'short', day: 'numeric', month: 'short' })}, ${formatTime(new Date(at), state.status ? state.status.timeFormat : '24h')}`;
  const tiles = [
    d.processor !== null ? tile('Processor', `${Math.round(d.processor)}°C`, d.processorMax24h !== null ? `Hottest today ${Math.round(d.processorMax24h)}°C` : '', heat(d.processor)) : '',
    n.case !== null ? tile('Case', `${Math.round(n.case)}°C`, 'What a hand feels', caseHeat(n.case)) : '',
    n.processorMhz !== null ? tile('Processor speed', speed(n.processorMhz),
      n.processorLimitMhz && n.processorTopMhz && n.processorLimitMhz < n.processorTopMhz ? `Held at ${speed(n.processorLimitMhz)} to cool down` : n.processorTopMhz ? `Up to ${speed(n.processorTopMhz)}` : '') : '',
    n.processorUse !== null ? tile('Processor use', `${Math.round(n.processorUse)}%`, `${n.cores} cores${n.load !== null ? ` · load ${n.load.toFixed(1)}` : ''}`, n.processorUse >= 80 ? 'warm' : '') : '',
    n.graphicsMhz !== null ? tile('Graphics speed', speed(n.graphicsMhz), n.graphicsTopMhz ? `Up to ${speed(n.graphicsTopMhz)}` : '') : '',
    n.watts !== null ? tile('Power', `${n.watts.toFixed(1)} W`, d.battery && d.battery.onCharger ? 'Through the battery' : 'From the battery') : '',
    d.memoryTotal ? tile('Memory', `${Math.round(100 * (1 - d.memoryAvailable / d.memoryTotal))}%`, `${size(d.memoryTotal - d.memoryAvailable)} of ${size(d.memoryTotal)}`) : '',
    d.battery ? tile('Battery', `${d.battery.percent}%`, d.battery.onCharger ? 'Plugged in' : 'Not plugged in', d.battery.percent < 20 ? 'bad' : '') : '',
  ].filter(Boolean);

  const cards = [h('div', { class: 'stat-tiles' }, ...tiles)];
  cards.push(h('div', { class: d.warnings.length ? 'card health-warnings' : 'card health-ok' },
    ...(d.warnings.length ? [h('h2', null, '⚠️ Worth a look'), ...d.warnings.map((/** @type {string} */ w) => h('p', null, w))]
      : [h('h2', null, '✅ All looks healthy')])));

  const b = d.battery;
  if (b) {
    // A Surface with Battery Limit on stops at about 50% on the charger: that's on purpose, and kinder to the battery.
    const held = b.onCharger && /not charging/i.test(b.status) && b.percent >= 45 && b.percent <= 60;
    cards.push(h('div', { class: 'card' }, h('h2', null, '🔋 Battery'),
      bar(`${b.percent}% charged`, b.percent, b.percent < 20 ? 'bad' : 'good'),
      b.healthPercent !== null ? bar(`Holds ${b.healthPercent}% of its charge when new`, b.healthPercent, b.healthPercent < 70 ? 'bad' : b.healthPercent < 85 ? 'warm' : 'good') : '',
      kv(/** @type {[string, string][]} */ ([
        ['Charger', b.onCharger === null ? 'Unknown' : b.onCharger ? 'Plugged in' : 'Not plugged in'],
        ['Status', held ? 'Held at about 50% (Battery Limit is on, which is good for a screen always on charge)' : b.status],
        ...(b.cycles ? [['Charge cycles', String(b.cycles)]] : []),
      ]))));
  }

  if (d.temperatures.length) {
    cards.push(h('div', { class: 'card' }, h('h2', null, '🌡️ Every temperature'),
      h('p', { class: 'muted small-text' }, 'Above 85°C the processor is too hot and may slow down or switch itself off. The case sensors are what a hand feels.'),
      kv(sensors(d.temperatures))));
  }

  const rows = /** @type {HTMLElement[]} */ ([]);
  if (d.storageTotal) rows.push(bar(`Storage: ${size(d.storageFree)} free of ${size(d.storageTotal)}`, 100 * (1 - d.storageFree / d.storageTotal), d.storageFree * 10 < d.storageTotal ? 'bad' : 'good'));
  if (d.memoryTotal) rows.push(bar(`Memory: ${size(d.memoryTotal - d.memoryAvailable)} in use of ${size(d.memoryTotal)}`, 100 * (1 - d.memoryAvailable / d.memoryTotal), d.memoryAvailable * 10 < d.memoryTotal ? 'bad' : 'good'));
  const up = d.uptimeSeconds;
  cards.push(h('div', { class: 'card' }, h('h2', null, '💾 Storage and memory'), ...rows,
    kv([['Running for', up >= 86400 ? `${Math.floor(up / 86400)} days ${Math.floor((up % 86400) / 3600)} h` : `${Math.floor(up / 3600)} h ${Math.floor((up % 3600) / 60)} min`]])));

  if (d.stops.length) {
    cards.push(h('div', { class: 'card' }, h('h2', null, '⏻ Recent stops'),
      h('p', { class: 'muted' }, 'Each time Grev Home stopped, and how the device was just before.'),
      ...d.stops.map((/** @type {any} */ s) => h('div', { class: 'health-stop' },
        h('span', { class: s.clean ? 'ok' : 'bad' }, s.clean ? '✓ Shut down properly' : '✕ Lost power or crashed'),
        h('span', null, when(s.at)),
        h('span', { class: 'muted' }, [s.last.processor !== null ? `${Math.round(s.last.processor)}°C` : null,
          s.last.battery !== null ? `battery ${s.last.battery}%` : null,
          s.last.onCharger === false ? 'not on charger' : null].filter(Boolean).join(' · '))))));
  }
  return cards;
}

/**
 * Admin → Heat manager: the processor's temperature, the top speed allowed now, and what it last did.
 * @param {any} s the agent's /api/device/heat @param {() => void} again
 */
function heatCards(s, again) {
  const toggle = h('button', { class: s.on ? 'choice on' : 'choice', onClick: async () => {
    try { await api.setHeat(!s.on); toast(s.on ? 'Heat manager off' : 'Heat manager on'); again(); }
    catch (e) { toast(/** @type {Error} */ (e).message); }
  } }, s.on ? '✓ On' : 'Off');
  const limited = s.limitMhz < s.topMhz;
  const window = h('div', { class: 'card heat-window' },
    h('div', { class: 'row' }, h('h2', { style: { flex: '1' } }, '🌡️ Heat manager'), s.available ? toggle : ''),
    s.available ? h('div', { class: 'heat-now' },
      h('div', null, h('span', { class: 'muted small-text' }, 'Processor'), h('b', { class: `big-temp ${heat(s.processor ?? 0)}` }, s.processor !== null ? `${Math.round(s.processor)}°C` : '–')),
      h('div', null, h('span', { class: 'muted small-text' }, 'Top speed allowed'), h('b', { class: `big-temp ${limited ? 'warm' : 'good'}` }, speed(s.limitMhz)))) : '',
    h('p', { class: limited ? '' : 'muted' }, s.state),
    s.available ? bar(`${speed(s.floorMhz)} lowest · ${speed(s.topMhz)} full`, 100 * (s.limitMhz - s.floorMhz * 0.8) / (s.topMhz - s.floorMhz * 0.8), limited ? 'warm' : 'good') : '',
    h('p', { class: 'muted small-text' }, `It does nothing in normal use. If the processor stays above ${s.hotCelsius}°C for three minutes, it lowers the top speed a step a minute, never below ${speed(s.floorMhz)}, and gives it back as it cools. It looks every 10 seconds, which uses next to no power.`));
  const recent = s.recent.length ? h('div', { class: 'card' }, h('h2', null, 'What it did'),
    ...s.recent.map((/** @type {{ at: string, text: string }} */ e) => h('div', { class: 'list-item' },
      h('span', { class: 'muted', style: { minWidth: '90px' } }, formatTime(new Date(e.at), state.status ? state.status.timeFormat : '24h')), h('span', null, e.text)))) : '';
  return /** @type {HTMLElement[]} */ ([window, recent].filter(Boolean));
}

/**
 * Admin → Tasks: open GrevStore apps (which can be closed here), then everything running, busiest first.
 * @param {any} t the agent's /api/device/tasks @param {any} store @param {() => void} again
 */
function taskCards(t, store, again) {
  /** @type {import('../apps.js').StoreApp[]} */
  const open = store && store.session && store.session.open
    ? store.session.open.map((/** @type {{ app: string }} */ o) => store.apps.find((/** @type {any} */ a) => a.id === o.app)).filter(Boolean) : [];
  const apps = h('div', { class: 'card' }, h('h2', null, 'Open apps'),
    ...(open.length ? open.map((app) => h('div', { class: 'list-item' }, h('span', { class: 'task-icon' }, appIcon(app)), h('span', { style: { flex: '1' } }, app.name),
      h('button', { class: 'danger', onClick: async () => { await closeApp(app); toast(`${app.name} closed`); again(); } }, 'Close')))
      : [h('p', { class: 'muted' }, 'No apps are open.')]));
  const list = h('div', { class: 'card' },
    h('div', { class: 'row' }, h('h2', { style: { flex: '1' } }, 'Running'),
      h('span', { class: 'muted' }, `${t.processor !== null ? `Processor ${Math.round(t.processor)}% · ` : ''}${t.count} programs`)),
    h('div', { class: 'task-table' },
      h('span', { class: 'muted small-text' }, 'What'), h('span', { class: 'muted small-text' }, 'Who'), h('span', { class: 'muted small-text' }, 'Processor'), h('span', { class: 'muted small-text' }, 'Memory'),
      ...t.tasks.flatMap((/** @type {any} */ p) => [
        h('span', { title: `${p.command} (${p.pid})` }, p.name, p.name !== p.command ? h('span', { class: 'muted small-text' }, `  ${p.command}`) : ''),
        h('span', { class: 'muted' }, p.user),
        h('span', { class: p.processor >= 50 ? 'warm' : '' }, `${p.processor.toFixed(1)}%`),
        h('span', null, p.memory ? size(p.memory) : '–'),
      ])),
    h('p', { class: 'muted small-text' }, 'Updated every 3 seconds while this is open. Processor is the share of the whole processor.'));
  return [apps, list];
}
