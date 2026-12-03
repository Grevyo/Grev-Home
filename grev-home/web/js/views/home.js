// @ts-check
// Front page: a grid of tiles. Apps added from GrevStore get a tile each, next to the GrevStore tile.
import { api } from '../api.js';
import { h, avatar } from '../ui.js';
import { state, go, lock } from '../main.js';
import { clockTile, dateTile, weatherTile, launchTile, agendaTile, choresTile, dinnerTile, notesTile, weekTile } from '../tiles.js';
import { openRecords } from './family.js';
import { organiserScreen } from './organiser.js';
import { appIcon, homeApps, openApp } from '../apps.js';
import { openAssistant } from '../assistant.js';

/** A home screen tile for a GrevStore app. @param {import('../apps.js').StoreApp} app */
function appTile(app) {
  const installing = app.state === 'installing';
  return h('button', { class: installing ? 'tile launch app-tile soon' : 'tile launch app-tile', onClick: () => (installing ? go('store') : openApp(app)) },
    appIcon(app), h('div', { class: 'medium' }, app.name), h('div', { class: 'small' }, installing ? 'Installing…' : app.summary));
}

/** @param {HTMLElement} root */
export function renderHome(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const who = state.member;
  /** @type {(() => void)[]} */
  const stops = [];
  /** @param {{ el: HTMLElement, stop?: () => void }} tile */
  const add = (tile) => { if (tile.stop) stops.push(tile.stop); return tile.el; };

  const storeTile = add(launchTile('🛍️', 'GrevStore', 'Add apps like Netflix', () => go('store')));
  const tiles = h('div', { class: 'tiles' },
    add(clockTile(status.timeFormat)),
    add(weatherTile(() => go('weather'))),
    add(agendaTile(status.members, status.timeFormat, () => go('calendar'))),
    add(dateTile()),
    add(launchTile('📅', 'Calendar', 'Family calendar', () => go('calendar'))),
    add(launchTile('⚙️', 'Settings', 'Wi-Fi, brightness, family', () => go('settings'))),
    add(choresTile(status.members, () => organiserScreen('chores'))),
    add(dinnerTile(() => organiserScreen('meals'))),
    add(notesTile(() => openRecords('note'))),
    add(weekTile(() => openRecords('countdown'))),
    add(launchTile('🏡', 'Family hub', 'Notes, contacts, rewards', () => go('hub'))),
    add(launchTile('🛒', 'Lists', 'Shopping and to-dos', () => organiserScreen('lists'))),
    add(launchTile('⏲️', 'Kitchen timers', 'Countdowns with an alarm', () => go('kitchen'))),
    add(launchTile('🧊', 'Kitchen stock', 'Fridge, freezer and cupboards', () => go('stock'))),
    add(launchTile('▶️', 'YouTube Kitchen', 'Cooking videos, with timers', () => go('videos'))),
    storeTile,
    add(launchTile('💡', 'Smart home', 'Lights, heating, plugs', () => go('smarthome'))));

  // Apps added from GrevStore go just before the GrevStore tile.
  api.store().then((data) => { if (storeTile.isConnected) storeTile.before(...homeApps(data).map(appTile)); }).catch(() => {});

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      h('img', { src: 'assets/grev-home-wordmark.png', alt: 'Grev Home' }),
      h('span', { class: 'spacer' }),
      h('span', { class: 'chip' }, who ? avatar(who) : h('span', { class: 'avatar', style: { background: 'linear-gradient(135deg,#2fc7ff,#8b5cf6)' } }, '🏠'), who ? who.name : 'Family'),
      h('button', { class: 'ask-grev', onClick: openAssistant }, '✨ Ask Grev'),
      h('button', { onClick: lock }, '🔒 Lock')),
    tiles));

  return () => stops.forEach((stop) => stop());
}
