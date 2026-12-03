// @ts-check
// The panel down the left of every screen after unlocking: Home, Calendar, the categories, Settings and Lock.
import { h } from './ui.js';
import { state, go, lock } from './main.js';

/**
 * The categories, and the tiles on each one's page (views/home.js makes the tiles). GrevStore apps go in "apps".
 * @type {{ id: string, icon: string, name: string, tiles: string[] }[]}
 */
export const CATEGORIES = [
  { id: 'plans', icon: '📌', name: 'Plans', tiles: ['agenda', 'week', 'today', 'calendar', 'school', 'weather-page'] },
  { id: 'kitchen', icon: '🍽️', name: 'Kitchen', tiles: ['dinner', 'lists', 'stock', 'timers', 'videos'] },
  { id: 'family', icon: '👪', name: 'Family', tiles: ['notes', 'chores', 'routines', 'money', 'votes', 'hub'] },
  { id: 'house', icon: '💡', name: 'House', tiles: ['smarthome', 'guests', 'files'] },
  { id: 'apps', icon: '🎬', name: 'Apps', tiles: ['browser', 'photos', 'radio', 'store'] },
];

/** @param {string} id a category */
export function openCategory(id) { state.category = id; go('category'); }

export function sidePanel() {
  const here = state.screen === 'settings' || state.screen === 'calendar' ? state.screen : state.category || 'home';
  /** @param {string} id @param {string} icon @param {string} name @param {() => void} open */
  const item = (id, icon, name, open) => h('button', { class: id === here ? 'active' : '', 'aria-current': id === here ? 'page' : null, onClick: open },
    h('span', { class: 'icon' }, icon), h('span', null, name));
  return h('nav', { class: 'side-panel', 'aria-label': 'Grev Home' },
    item('home', '🏡', 'Home', () => go('home')),
    item('calendar', '📅', 'Calendar', () => { state.category = ''; go('calendar'); }),
    ...CATEGORIES.map((c) => item(c.id, c.icon, c.name, () => openCategory(c.id))),
    h('span', { class: 'spacer' }),
    item('settings', '⚙️', 'Settings', () => go('settings')),
    item('lock', '🔒', 'Lock', lock));
}
