// @ts-check
// What has been shown as a banner lately, for the list under the top bar.

/** @typedef {{ at: number, icon: string, title: string, detail: string, isPrivate: boolean, seen: boolean }} Notification */
const KEY = 'notifications';
/** Newest first. @type {Notification[]} */
let list = [];
try { list = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { /* start again */ }
let changed = () => {};

function save() {
  list = list.slice(0, 30);
  localStorage.setItem(KEY, JSON.stringify(list.filter((n) => !n.isPrivate))); // private ones are never kept
  changed();
}

/** @param {() => void} fn */
export function onNotifications(fn) { changed = fn; }
export const notifications = () => list;
/** @param {string} icon @param {string} title @param {string} detail @param {boolean} isPrivate goes when the screen locks */
export function addNotification(icon, title, detail, isPrivate) { list.unshift({ at: Date.now(), icon, title, detail, isPrivate, seen: false }); save(); }
export function seenNotifications() { list.forEach((n) => { n.seen = true; }); save(); }
export function clearNotifications() { list = []; save(); }
export function forgetPrivateNotifications() { list = list.filter((n) => !n.isPrivate); save(); }
