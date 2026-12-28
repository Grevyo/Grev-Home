// @ts-check
// What has been shown as a banner lately, for the list under the top bar (and over an open app).
import { api } from './api.js';
import { dateText, formatTime } from './ui.js';
import { state } from './main.js';
import { inApp } from './in-app.js';

/** @typedef {{ at: number, icon: string, title: string, detail: string, isPrivate: boolean, seen: boolean, when?: string }} Notification */
const KEY = 'notifications';
/** Newest first. @type {Notification[]} */
let list = [];
try { list = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { /* start again */ }
let changed = () => {};

function save() {
  if (inApp) { changed(); return; } // these are only a copy
  list = list.slice(0, 30);
  localStorage.setItem(KEY, JSON.stringify(list.filter((n) => !n.isPrivate))); // private ones are never kept
  changed();
  shareNotifications();
}

/** When it was shown: the time today, or the day. @param {Notification} n */
export function shownAt(n) {
  if (n.when) return n.when;
  const at = new Date(n.at);
  return at.toDateString() === new Date().toDateString() ? formatTime(at, state.status ? state.status.timeFormat : '24h') : dateText(at, { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Around an app: the ones Grev Home shared. New ones ring the bell. @param {import('./in-app.js').AroundApp['notifications']} shared @param {boolean} first */
export function copyNotifications(shared, first) {
  const old = new Set(list.filter((n) => n.seen).map((n) => n.title + n.when));
  list = shared.map((n) => ({ at: 0, icon: n.icon, title: n.title, detail: n.detail || '', when: n.when, isPrivate: false, seen: first || old.has(n.title + n.when) }));
  changed();
}

/** For the panel over an app, which can't see this page's. */
export function shareNotifications() {
  api.shareNotifications(list.map((n) => ({ icon: n.icon, title: n.title, detail: n.detail, when: shownAt(n) }))).catch(() => {});
}

/** @param {() => void} fn */
export function onNotifications(fn) { changed = fn; }
export const notifications = () => list;
/** @param {string} icon @param {string} title @param {string} detail @param {boolean} isPrivate goes when the screen locks */
export function addNotification(icon, title, detail, isPrivate) { list.unshift({ at: Date.now(), icon, title, detail, isPrivate, seen: false }); save(); }
export function seenNotifications() { list.forEach((n) => { n.seen = true; }); save(); }
export function clearNotifications() { list = []; save(); }
export function forgetPrivateNotifications() { list = list.filter((n) => !n.isPrivate); save(); }
