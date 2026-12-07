// @ts-check
// Minimise and open: on every screen, a panel that sits with others (Settings, Admin, the apps) can be minimised by
// tapping its heading, and so can a group of things under a heading (rooms in Smart home, a Dot's buttons). The screen
// remembers what's minimised. Nothing needs to ask for this: it finds the headings as they're drawn.
import { feel } from './feel.js';

const KEY = 'minimised';
/** Heading → minimised (true) or opened (false). Headings never touched follow data-fold-start. @type {Record<string, boolean>} */
let chosen = {};
try { chosen = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { chosen = {}; }

/** A panel's heading: its first line, or a heading at the start of its first row (with buttons beside it). */
const PANEL = '.card:not(.editor-card) > h2:first-child, .card:not(.editor-card) > .row:first-child > h2';
/** A group's heading: what follows it, up to the next one, is the group. */
const GROUP = 'h3.device-group, h3.group-head';

const app = () => /** @type {HTMLElement} */ (document.getElementById('app'));
const nameOf = (/** @type {HTMLElement} */ head) => (head.dataset.fold || head.textContent || '').trim();
/** Where more than two panels sit together, only the first starts open, so a long page starts as a list of headings. @param {HTMLElement} head */
const startsShut = (head) => {
  if (head.dataset.foldStart) return head.dataset.foldStart === 'shut';
  const card = head.matches(GROUP) ? null : head.closest('.card');
  const all = card && card.parentElement ? card.parentElement.querySelectorAll(':scope > .card') : [];
  return all.length > 2 && all[0] !== card;
};
const isShut = (/** @type {HTMLElement} */ head) => chosen[nameOf(head)] ?? startsShut(head);

/** @param {HTMLElement} head */
function apply(head) {
  if (head.matches(GROUP)) {
    const shut = isShut(head);
    head.classList.add('fold-head');
    head.classList.toggle('shut', shut);
    for (let next = head.nextElementSibling; next && !next.matches(GROUP); next = next.nextElementSibling) next.classList.toggle('fold-away', shut);
    return;
  }
  const card = /** @type {HTMLElement} */ (head.closest('.card'));
  const top = /** @type {HTMLElement} */ (head.parentElement === card ? head : head.parentElement);
  // A panel on its own (a message, a single form) has nothing to make room for.
  const together = !!card.parentElement && card.parentElement.querySelectorAll(':scope > .card').length > 1;
  const shut = together && isShut(head);
  head.classList.toggle('fold-head', together);
  head.classList.toggle('shut', shut);
  top.classList.toggle('fold-top', together);
  card.classList.toggle('folded', shut);
}

let queued = false;
function scan() {
  queued = false;
  // What was minimised but has lost its heading (redrawn as a message, say) shows again: nothing could open it.
  const before = new Set(app().querySelectorAll('.folded, .fold-away'));
  for (const head of app().querySelectorAll(`${PANEL}, ${GROUP}`)) apply(/** @type {HTMLElement} */ (head));
  for (const el of before) {
    const card = el.classList.contains('folded') && !el.querySelector(':scope > .fold-top > .fold-head, :scope > .fold-head');
    let group = false;
    if (el.classList.contains('fold-away')) {
      group = true;
      for (let prev = el.previousElementSibling; prev; prev = prev.previousElementSibling) if (prev.matches(GROUP)) { group = false; break; }
    }
    if (card) el.classList.remove('folded');
    if (group) el.classList.remove('fold-away');
  }
}

/** Starts watching the screen for headings. */
export function startMinimise() {
  new MutationObserver((records) => {
    if (queued || !records.some((r) => [...r.addedNodes].some((n) => n instanceof Element))) return;
    queued = true;
    queueMicrotask(scan); // before it's painted, so nothing jumps
  }).observe(app(), { childList: true, subtree: true });
  app().addEventListener('click', (e) => {
    const head = e.target instanceof Element ? /** @type {HTMLElement | null} */ (e.target.closest('.fold-head')) : null;
    if (!head) return;
    const shut = !isShut(head);
    chosen[nameOf(head)] = shut;
    localStorage.setItem(KEY, JSON.stringify(chosen));
    (shut ? feel.close : feel.open)();
    scan();
  });
  scan();
}
