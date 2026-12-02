// @ts-check
// Front page: a grid of tiles. Built-in tiles for now; store apps add their own tiles in Stage 6.
import { h, avatar } from '../ui.js';
import { state, go, lock } from '../main.js';
import { clockTile, dateTile, weatherTile, launchTile, agendaTile, choresTile, dinnerTile } from '../tiles.js';
import { organiserScreen } from './organiser.js';

/** @param {HTMLElement} root */
export function renderHome(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const who = state.member;
  /** @type {(() => void)[]} */
  const stops = [];
  /** @param {{ el: HTMLElement, stop?: () => void }} tile */
  const add = (tile) => { if (tile.stop) stops.push(tile.stop); return tile.el; };

  const tiles = h('div', { class: 'tiles' },
    add(clockTile(status.timeFormat)),
    add(weatherTile()),
    add(agendaTile(status.members, status.timeFormat, () => go('calendar'))),
    add(dateTile()),
    add(launchTile('📅', 'Calendar', 'Family calendar', () => go('calendar'))),
    add(launchTile('⚙️', 'Settings', 'Wi-Fi, brightness, family', () => go('settings'))),
    add(choresTile(status.members, () => organiserScreen('chores'))),
    add(dinnerTile(() => organiserScreen('meals'))),
    add(launchTile('🛒', 'Lists', 'Shopping and to-dos', () => organiserScreen('lists'))),
    add(launchTile('⏲️', 'Kitchen timers', 'Countdowns with an alarm', () => go('kitchen'))),
    add(launchTile('▶️', 'YouTube Kitchen', 'Cooking videos, with timers', () => go('videos'))),
    add(launchTile('💡', 'Smart Home', 'Coming in Stage 9', null)));

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      h('img', { src: 'assets/grev-home-wordmark.png', alt: 'Grev Home' }),
      h('span', { class: 'spacer' }),
      h('span', { class: 'chip' }, who ? avatar(who) : h('span', { class: 'avatar', style: { background: 'linear-gradient(135deg,#2fc7ff,#8b5cf6)' } }, '🏠'), who ? who.name : 'Family'),
      h('button', { onClick: lock }, '🔒 Lock')),
    tiles));

  return () => stops.forEach((stop) => stop());
}
