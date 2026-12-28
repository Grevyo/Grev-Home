// @ts-check
// Search: anything in Grev Home by a word of it. Plans, lists, food, recipes, notes and the rest come from the agent (as whoever's signed in
// may see them); pages, settings and apps are found here. What isn't there can be asked of Local AI, or looked for as a recipe.
import { api } from '../api.js';
import { h, toast, avatar, openKeyboard } from '../ui.js';
import { state, go } from '../main.js';
import { FEATURES } from '../features.js';
import { SECTIONS, openSettings } from './settings.js';
import { KINDS } from './family.js';
import { appIcon, openApp } from '../apps.js';
import { askLabel, openAssistant } from '../assistant.js';

/** @typedef {{ icon: Node | string, title: string, detail?: string | null, open: () => void, memberId?: string | null }} Found */

/** Other words for pages: what someone might call them. @type {Record<string, string>} */
const ALSO = {
  news: 'headlines stories articles keywords topics follow', lists: 'shopping to do groceries packing', stock: 'food fridge freezer cupboard pantry barcode receipt scan', dinner: 'recipes cooking tea lunch breakfast food', tomorrow: 'dinner ideas what can we make prep',
  timers: 'alarm countdown egg', week: 'birthdays christmas', calendar: 'events appointments leave holiday sick work shift', 'weather-page': 'rain forecast temperature', smarthome: 'lights heating plugs home assistant',
  dots: 'alexa echo speaker', whiteboard: 'draw scribble paint', voice: 'record message microphone', feelings: 'mood how are you check in', photos: 'pictures videos', money: 'allowance savings',
  'lock-screen': 'idle photo frame clock background', guests: 'wifi babysitter', school: 'homework lunch menu term', browser: 'web google', notes: 'sticky', contacts: 'phone number doctor plumber', medicines: 'medication tablets pills dose', bins: 'recycling rubbish collection', emergency: '999 111 help doctor', parcels: 'delivery post', plants: 'water garden', info: 'stopcock fuse box how to', bills: 'subscriptions council tax', bags: 'pe kit library swimming', recipes: 'cooking meals', alarms: 'wake up', store: 'apps games install',
};
const SETTINGS_ALSO = /** @type {Record<string, string>} */ ({
  display: 'brightness screen clock dates font size theme', sound: 'volume', wifi: 'wifi network internet', family: 'members people pin password', calendars: 'google icloud outlook sync', bedtime: 'wind down', presence: 'who is home phone',
  location: 'travel weather town', ai: 'grevmind assistant gm-home', smarthome: 'home assistant', updates: 'version upgrade', backups: 'restore undo recover deleted save copy', about: 'version', power: 'restart shut down turn off', connections: 'server',
});

/** The last search, for coming back to it. */
let last = '';
/** @param {string} s */
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '');
/** Every word of it somewhere, at the start of a word. @param {string[]} words @param {string} text */
const fits = (words, text) => { const all = ` ${plain(text)}`.replace(/[^\p{L}\p{N}]+/gu, ' '); return words.every((w) => all.includes(` ${w}`)); };

/** @param {string} asked @returns {Promise<{ name: string, found: Found[] }[]>} */
async function everything(asked) {
  const words = plain(asked).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const [data, store] = await Promise.all([api.search(asked), api.store().catch(() => null)]);
  const pages = Object.entries(FEATURES).filter(([id, f]) => fits(words, `${f.name} ${f.about} ${ALSO[id] || ''}`)).map(([, f]) => /** @type {Found} */ ({ icon: f.icon, title: f.name, detail: f.about, open: f.open }));
  const kinds = Object.entries(KINDS).filter(([, k]) => fits(words, `${k.name} ${k.blurb}`)).map(([id, k]) => /** @type {Found} */ ({ icon: k.icon, title: k.name, detail: k.blurb, open: () => go('records', id) }));
  const settings = SECTIONS.filter(([id, label]) => fits(words, `${label} ${SETTINGS_ALSO[id] || ''}`)).map(([id, label]) => { const [icon, name] = label.split('  '); return /** @type {Found} */ ({ icon, title: name, detail: 'Settings', open: () => openSettings(id) }); });
  const apps = (store ? store.apps : []).filter((a) => a.state === 'installed' && fits(words, `${a.name} ${a.summary}`)).map((a) => /** @type {Found} */ ({ icon: appIcon(a), title: a.name, detail: a.summary, open: () => openApp(a) }));
  /** @type {Map<string, Found[]>} */
  const groups = new Map();
  for (const hit of data) {
    const at = hit.go.indexOf('/');
    const [screen, part] = at < 0 ? [hit.go, ''] : [hit.go.slice(0, at), hit.go.slice(at + 1)];
    groups.set(hit.group, [...(groups.get(hit.group) || []), { icon: hit.icon, title: hit.title, detail: hit.detail, memberId: hit.memberId, open: () => go(/** @type {any} */ (screen), part) }]);
  }
  const all = { name: 'Pages', found: [...pages, ...kinds.filter((k) => !pages.some((p) => p.title === k.title))].slice(0, 8) };
  // A page by its name comes first; one that only mentions it comes after what was found.
  const named = all.found.some((f) => fits(words, f.title));
  return [...(named ? [all] : []), ...[...groups].map(([name, found]) => ({ name, found })), ...(named ? [] : [all]), { name: 'Settings', found: settings }, { name: 'Apps', found: apps }].filter((g) => g.found.length);
}

/** @param {HTMLElement} root */
export function renderSearch(root) {
  const results = h('div', { class: 'organiser-body search-body' });
  let mine = 0;
  const type = () => openKeyboard({ title: 'Search Grev Home', value: last, maxLength: 60, onDone: (v) => { last = v.trim(); look(); } });
  const box = h('button', { class: 'field search-box', onClick: type });

  async function look() {
    box.textContent = last ? `🔍 ${last}` : '🔍 What are you looking for?';
    if (!last) { results.replaceChildren(h('p', { class: 'muted' }, 'Finds plans, lists, food, recipes, notes, contacts, school, settings, apps and every page.')); return; }
    const asked = last;
    const turn = ++mine;
    try {
      const groups = await everything(asked);
      if (turn !== mine || !results.isConnected) return;
      const members = state.status ? state.status.members : [];
      results.replaceChildren(...(groups.length ? [] : [h('p', { class: 'muted' }, `Nothing here for “${asked}”.`)]),
        h('div', { class: 'search-groups' }, ...groups.map((g) => h('div', { class: 'card search-group' }, h('h2', null, g.name),
          ...g.found.map((f) => { const who = members.find((m) => m.grevId === f.memberId); return h('button', { onClick: f.open }, h('span', { class: 'search-icon' }, f.icon), h('span', { class: 'search-text' }, h('b', null, f.title), f.detail ? h('small', null, f.detail) : ''), who ? avatar(who) : ''); })))),
        h('div', { class: 'choices' }, h('button', { onClick: () => openAssistant(asked) }, `${askLabel()} about “${asked}”`), h('button', { onClick: () => go('meals', `find:${asked}`) }, `🍽️ Find “${asked}” recipes`)));
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, box), results));
  look();
  if (state.part === 'new') { state.part = ''; last = ''; look(); type(); }
}
