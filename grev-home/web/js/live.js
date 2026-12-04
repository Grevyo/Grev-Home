// @ts-check
// What's going on behind a tile that opens something: today's date on Calendar, what's left on Lists, a running timer.
import { api } from './api.js';
import { h } from './ui.js';
import { state } from './main.js';
import { isPlaying, nowPlaying } from './player.js';
import { timerSummaries } from './views/kitchen.js';

/** @typedef {{ icon?: Node | string, text?: string, on?: boolean }} Live what to show instead of the tile's own; on: it's happening now */
/** @param {number} n @param {string} one @param {string} [many] */
const some = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;

/** A page from a tear-off calendar. @param {string} top @param {string | number} big */
export const page = (top, big) => h('span', { class: 'tear-off' }, h('b', null, top), h('span', null, String(big)));

/** How often to look (in seconds), and what to show. @type {Record<string, [number, () => Promise<Live> | Live]>} */
export const LIVE = {
  calendar: [60, () => { const now = new Date(); return { icon: page(now.toLocaleDateString('en-GB', { weekday: 'short' }), now.getDate()) }; }],
  'weather-page': [600, async () => {
    const report = await api.weather();
    return report ? { icon: report.now.icon, text: `${Math.round(report.now.temperature)}° · ${report.now.summary}` } : {};
  }],
  lists: [60, async () => {
    const left = (await api.lists()).filter((/** @type {any} */ l) => l.open);
    return left.length ? { text: left.slice(0, 2).map((/** @type {any} */ l) => `${l.name}: ${l.open}`).join(' · '), on: true } : { text: 'Nothing left to get' };
  }],
  stock: [300, async () => {
    const low = (await api.inventory()).items.filter((/** @type {any} */ { item: i }) => i.quantity <= 0 || (i.min !== null && i.quantity <= i.min)).length;
    return low ? { text: `${some(low, 'thing')} running low`, on: true } : {};
  }],
  timers: [1, () => {
    const [timer] = timerSummaries();
    return timer ? { icon: h('span', { class: timer.done ? 'live-time ringing' : 'live-time' }, timer.text), text: timer.label, on: true } : {};
  }],
  rewards: [60, async () => {
    const owed = (await api.owedRewards()).reduce((/** @type {number} */ n, /** @type {any} */ r) => n + r.count, 0);
    return owed ? { text: `${some(owed, 'reward')} to give`, on: true } : {};
  }],
  school: [300, async () => {
    const left = (await api.school()).homework.filter((/** @type {any} */ x) => !x.done).length;
    return left ? { text: `${left} homework to do`, on: true } : {};
  }],
  money: [300, async () => {
    const mine = state.member && (await api.money()).accounts.find((/** @type {any} */ a) => a.memberId === state.member?.grevId);
    return mine && mine.balance ? { text: `You have £${(mine.balance / 100).toFixed(2)}`, on: true } : {};
  }],
  votes: [60, async () => {
    const open = (await api.polls()).find((/** @type {any} */ p) => !p.closed);
    return open ? { text: open.question, on: true } : {};
  }],
  smarthome: [30, async () => {
    const lights = (await api.smartHomeDevices()).devices.filter((/** @type {any} */ d) => d.entityId.startsWith('light.') && d.state === 'on').length;
    return lights ? { icon: h('span', { class: 'live-bulb' }, '💡'), text: `${some(lights, 'light')} on`, on: true } : {};
  }],
  radio: [2, () => {
    const station = isPlaying() && nowPlaying();
    return station ? { icon: h('span', { class: 'live-bars' }, h('i'), h('i'), h('i'), h('i')), text: station.name, on: true } : {};
  }],
};
