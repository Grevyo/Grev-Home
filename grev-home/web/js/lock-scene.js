// @ts-check
// The lock screen's background and clock, and choosing how they look.
import { api, lastWeather } from './api.js';
import { h, avatar, toast } from './ui.js';
import { state } from './main.js';
import { SKY_CHOICES, sky } from './sky.js';
import { EVERY_CHOICE, LOCK_PHOTO_CHOICES, ORDER_CHOICE, PHOTO_SOURCES, SWAP_CHOICE, VIDEOS_CHOICE, slides } from './slides.js';
import { chooseLook, dress } from './tile-look.js';
import { BOARDS, lockBoard } from './lock-board.js';
import { CLOCK_FACES, writeClock } from './tiles.js';

/** @typedef {import('./tile-look.js').Choice} Choice */
/** @type {[string, string][]} */
const SHOW = [['', 'Show'], ['off', 'Hide']];
/** The screen has two parts: how it is when it locks, and how it is once it's been left a while. The second's choices are kept with a 2 in front. */
const LATER = '2';
const placements = {
  timepos: ['Time position', '.lock-clock .time'],
  datepos: ['Date position', '.lock-clock .date'],
  weatherpos: ['Weather position', '.weather-line'],
  planspos: ['Calendar and events position', '.lock-upcoming'],
  notespos: ['Pinned notes position', '.lock-notes'],
  homepos: ['Household name position', '.lock-home'],
  peoplepos: ['People and sign-in position', '.lock-people'],
};
const groups = {
  Timing: ['part', 'after', 'rest', 'animation'],
  Background: ['board', 'behind', ...SKY_CHOICES.map(([id]) => id), 'dim', 'sun'],
  Photos: ['photos', 'photos2', 'photos3', 'photos4', 'layout', 'every', 'swap', 'order', 'pan'],
  Motion: ['videos', 'preload', 'motion', 'still'],
  Positions: ['place', ...Object.keys(placements)],
  Visibility: ['weather', 'plans', 'notes', 'home', 'people', 'hint', 'switch'],
};
/** @type {[string, string][]} */
const POSITIONS = [['', 'Default'], ['top', 'Top'], ['left', 'Left'], ['right', 'Right'], ['bottom', 'Bottom']];

/** @param {Record<string, string>} look @returns {Choice[]} */
const choicesFor = (look) => [
  ['part', 'Changing', [['1', 'When it locks'], [LATER, 'After a while']]],
  ['animation', 'Animation', [['', 'Animated'], ['often', 'Often'], ['off', 'Off']]],
  .../** @type {Choice[]} */ (look.part === LATER ? [['after', 'Change to this after', [['', 'Never'], ['30', '30 seconds'], ['60', '1 minute'], ['120', '2 minutes'], ['300', '5 minutes'], ['600', '10 minutes'], ['1800', '30 minutes']]],
    // A photo frame that's been left a long time keeps changing photos, without the things that work the tablet hard.
    ['rest', 'Then rest, with just photos, after', [['', 'Never'], ['900', '15 minutes'], ['1800', '30 minutes'], ['3600', '1 hour'], ['7200', '2 hours']]]] : []),
  ['board', 'Showing', BOARDS.map(([id, icon, name]) => /** @type {[string, string]} */ ([id, `${icon} ${name}`]))],
  ['behind', 'Background', [['photos', 'Photos'], ['scene', 'Sky and scenery'], ['colour', 'Colour'], ['fade', 'Fading colour'], ['plain', 'Plain']]],
  .../** @type {Choice[]} */ (look.behind === 'scene' ? SKY_CHOICES : look.behind && look.behind !== 'photos' ? [] : [
    ...PHOTO_SOURCES, EVERY_CHOICE, SWAP_CHOICE, ORDER_CHOICE, VIDEOS_CHOICE, ...LOCK_PHOTO_CHOICES,
    ['dim', 'Photo brightness', [['', 'Standard'], ['bright', 'Brighter'], ['full', 'Full'], ['dark', 'Darker']]]]),
  ['place', 'Clock', [['', 'In the middle'], ['top', 'At the top'], ['bottom', 'At the bottom'], ['off', 'Hide']]],
  ...Object.entries(placements).map(([id, [label]]) => /** @type {Choice} */ ([id, label, POSITIONS])),
  ...CLOCK_FACES.map(([what, title, values]) => /** @type {Choice} */ ([what, what === 'face' ? 'Clock style' : title, values])),
  ['sun', 'Sun and moon', SHOW],
  ['weather', 'Weather', SHOW],
  ['plans', 'What’s coming up', SHOW],
  ['notes', 'Pinned notes', SHOW],
  ['home', 'Household name', SHOW],
  // Nobody could unlock it without them. Later, a touch brings them back.
  .../** @type {Choice[]} */ (look.part === LATER ? [['people', 'People', SHOW]] : []),
  ['hint', '“Tap your picture”', SHOW],
  ['switch', 'Buttons to change what it shows', SHOW],
];
/** What a slideshow starts with, when it's turned on. */
const SLIDESHOW = { plans: 'off', notes: 'off', home: 'off', people: 'off' };

/** Resting: photos still change, with a plain fade, but no videos, Live Photos, panning or slow zoom. @param {Record<string, string>} look */
const rested = (look) => ({ ...look, videos: 'off', pan: '', swap: look.swap === 'drift' ? '' : look.swap || '' });

/** One part's choices. @param {Record<string, string>} look @param {string} part */
const partOf = (look, part) => Object.fromEntries(Object.entries(look).filter(([what]) => what.startsWith(LATER) === (part === LATER)).map(([what, v]) => [part === LATER ? what.slice(1) : what, v]));

/**
 * @param {HTMLElement} screen the lock screen, which is dressed to match
 * @param {HTMLElement} weather its line of weather
 */
export function lockScene(screen, weather) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  /** Null until it has loaded. @type {Record<string, string> | null} */
  let look = null;
  /** @type {any} */
  let report = lastWeather;
  let night = false;
  const photos = slides((showing) => screen.classList.toggle('photos', showing));
  const scene = sky();
  const time = h('div', { class: 'time' });
  const date = h('div', { class: 'date' });
  const clock = h('div', { class: 'lock-clock' }, time, date, weather);
  const docks = Object.fromEntries(POSITIONS.slice(1).map(([id]) => [id, h('div', { class: 'lock-dock', 'data-dock': id })]));
  /** @type {Map<string, { element: HTMLElement, anchor: Comment }>} */
  const movable = new Map();
  /** The calendar or smart home, when that's what it shows. @type {{ kind: string, el: HTMLElement, stop: () => void } | null} */
  let board = null;
  const tick = () => writeClock(time, date, look || {}, status.timeFormat);
  const paint = () => {
    if (!look) return;
    // Behind the calendar or smart home is plain: nothing to read past, and photos and scenery don't run unseen.
    const behind = look.board ? 'plain' : look.behind || 'photos';
    if ((board ? board.kind : '') !== (look.board || '')) {
      if (board) { board.stop(); board.el.remove(); }
      board = look.board ? { kind: look.board, ...lockBoard(look.board) } : null;
      if (board) screen.querySelector('.lock-middle')?.append(board.el);
      screen.classList.toggle('with-board', !!board);
    }
    screen.classList.toggle('no-switch', !!look.switch);
    // At night the photos keep going, dimmed with the rest of the screen, resting (plain fades, no videos or panning).
    if (behind === 'photos') photos.play({ ...(night ? rested(look) : look), fit: '' });
    else { photos.pause(); screen.classList.remove('photos'); }
    screen.dataset.dim = look.dim || '';
    screen.dataset.animation = look.animation || '';
    screen.classList.toggle('with-scene', behind === 'scene');
    screen.classList.toggle('with-sun', behind === 'scene' || (!look.sun && !look.board));
    screen.classList.toggle('no-sun', !!look.sun || !!look.board);
    for (const part of ['plans', 'notes', 'home', 'people', 'hint']) screen.classList.toggle(`no-${part}`, !!look[part]);
    screen.dataset.place = look.place || '';
    for (const [id, [, selector]] of Object.entries(placements)) {
      let node = movable.get(id);
      if (!node) {
        const element = screen.querySelector(selector);
        if (!(element instanceof HTMLElement)) continue;
        const anchor = document.createComment(id);
        element.before(anchor);
        node = { element, anchor };
        movable.set(id, node);
      }
      const dock = docks[look[id]];
      if (dock && node.element.parentNode !== dock) dock.append(node.element);
      if (!dock && node.anchor.nextSibling !== node.element) node.anchor.after(node.element);
    }
    time.hidden = look.place === 'off' && !look.timepos;
    date.hidden = look.place === 'off' && !look.datepos || look.date === 'off';

    const paper = look.paper || '#2355C4';
    screen.classList.toggle('with-colour', behind === 'colour' || behind === 'fade');
    screen.style.background = behind === 'colour' ? paper : behind === 'fade' ? `linear-gradient(150deg, ${paper}, color-mix(in srgb, ${paper} 35%, #060e28))` : '';
    weather.hidden = !!look.weather;
    time.dataset.face = look.face || '';
    dress(clock, look);
    for (const part of [time, date, weather]) {
      const moved = part.parentNode !== clock;
      part.classList.toggle('moved-clock-part', moved);
      dress(part, moved ? look : {});
    }
    scene.path(!look.sun && !look.board);
    scene.paint(report, false, look, [time, date]);
    tick();
  };
  screen.append(photos.el, scene.el, photos.sound, ...Object.values(docks));
  const timer = setInterval(paint, 60 * 1000); // the sun moves, and the scenery changes
  return {
    clock, tick,
    /** @param {Record<string, string>} next */
    restyle(next) { look = next; paint(); },
    /** @param {any} latest */
    weather(latest) { report = latest; paint(); },
    /** @param {boolean} is */
    night(is) { night = is; paint(); },
    /** Keeps the photos still while a PIN is typed. @param {boolean} on */
    hold(on) { photos.hold(on); },
    stop() { clearInterval(timer); photos.stop(); if (board) board.stop(); },
  };
}

/** @param {HTMLElement} clock @param {HTMLElement} members @param {...HTMLElement} under what's under the clock */
export function lockLayout(clock, members, ...under) {
  const { household } = /** @type {NonNullable<typeof state.status>} */ (state.status);
  return [h('div', { class: 'lock-home muted' }, household || 'Grev Home'), h('div', { class: 'lock-middle' }, clock, ...under),
    h('div', { class: 'lock-people' }, members, h('div', { class: 'hint' }, 'Tap your picture to unlock'))];
}

/** How the family has it. Photos could be turned off in Display before there was more to choose. @returns {Promise<Record<string, string>>} */
export async function lockLook() {
  const look = await api.lockScreen();
  const { appearance } = /** @type {NonNullable<typeof state.status>} */ (state.status);
  return look.behind || !appearance || appearance.photoFrame ? look : { behind: 'plain', ...look };
}

/**
 * Shows the lock screen's first part, then the second once it's been left for long enough, and rests it after longer still. A touch can reveal sign-in while keeping the second layout.
 * @param {{ restyle: (look: Record<string, string>) => void }} scene @returns {{ stop: () => void, show: (board: string) => void }} show: what it shows from now on, whoever's here
 */
export function lockParts(scene) {
  /** @type {Record<string, string>} */
  let look = {};
  let timer = 0;
  let restTimer = 0;
  let later = false;
  let resting = false;
  let shownPeople = false;
  /** What's showing now, before resting. @type {Record<string, string>} */
  let shown = {};
  const show = (/** @type {Record<string, string>} */ next) => { shown = next; scene.restyle(resting ? rested(next) : next); };
  const first = () => {
    clearTimeout(timer);
    clearTimeout(restTimer);
    later = false;
    resting = false;
    show(partOf(look, '1'));
    wait();
    const rest = Number(partOf(look, LATER).rest || 0);
    if (rest) restTimer = window.setTimeout(() => { resting = true; show(shown); }, rest * 1000);
  };
  const wait = () => {
    clearTimeout(timer);
    const next = partOf(look, LATER);
    if (next.after) timer = window.setTimeout(() => { later = true; show(next); }, Number(next.after) * 1000);
  };
  const touched = (/** @type {PointerEvent} */ e) => {
    if (e.target instanceof Element && e.target.closest('.sound')) return;
    if (!later || shownPeople) return;
    const next = partOf(look, LATER);
    if (next.people) {
      shownPeople = true;
      show({ ...next, people: '', hint: '' });
    }
  };
  let on = true;
  window.addEventListener('pointerdown', touched);
  lockLook().catch(() => ({})).then((saved) => { if (on) { look = saved; first(); } });
  return {
    stop: () => { on = false; clearTimeout(timer); clearTimeout(restTimer); window.removeEventListener('pointerdown', touched); },
    show: (board) => {
      // Once it's been left a while, too: it was chosen to be looked at.
      const later = partOf(look, LATER).after ? [`${LATER}board`] : [];
      look = Object.fromEntries([...Object.entries(look).filter(([what]) => what !== 'board' && what !== `${LATER}board`), ...(board ? ['board', ...later].map((what) => [what, board]) : [])]);
      first();
      api.saveLockScreen(look).catch((e) => toast(/** @type {Error} */ (e).message));
    },
  };
}

/** Change how the lock screen looks, seeing it change. */
export async function editLockScreen() {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const saved = await lockLook().catch(() => /** @type {Record<string, string>} */ ({}));
  /** @type {Record<string, Record<string, string>>} */
  const parts = { 1: partOf(saved, '1'), [LATER]: partOf(saved, LATER) };
  let part = '1';
  const weather = h('div', { class: 'weather-line' });
  const screen = h('div', { class: 'screen lock center' });
  const scene = lockScene(screen, weather);
  screen.append(...lockLayout(scene.clock, h('div', { class: 'members' }, ...status.members.map((m) => h('span', { class: 'member' }, avatar(m, true), m.name))),
    h('div', { class: 'lock-upcoming' }, h('span', { class: 'lock-chip' }, '📅 16:00 · Family plans')),
    h('div', { class: 'lock-notes' }, h('span', { class: 'lock-note' }, '📌 Pinned note'))));
  const behind = h('div', { class: 'lock-trial' }, screen);
  document.body.append(behind);
  scene.restyle(parts[part]);
  api.weather().then((report) => {
    if (report) weather.textContent = `${report.now.icon}  ${Math.round(report.now.temperature)}°  ${report.now.summary}`;
    scene.weather(report);
  }).catch(() => {});
  const timer = setInterval(scene.tick, 1000);
  let changed = false;
  chooseLook(screen, { name: 'Lock screen', look: { ...parts[part], part }, size: '', own: choicesFor, groups, only: ['text', 'font', 'align'] }, ({ part: to = part, ...next }) => {
    if (to !== part) part = to;
    else {
      changed = true;
      // The first choice turns it on.
      if (part === LATER && !Object.keys(parts[LATER]).length && Object.keys(next).length) next = { ...SLIDESHOW, after: '60', ...next };
      // Reset goes back to photos, even if they were turned off in Display.
      parts[part] = part === LATER || next.behind ? next : { behind: 'photos', ...next };
    }
    scene.restyle(parts[part]);
    return { ...parts[part], part };
  }, async () => {
    clearInterval(timer);
    scene.stop();
    behind.remove();
    if (!changed) return;
    const look = { ...parts[1], ...Object.fromEntries(Object.entries(parts[LATER]).map(([what, v]) => [LATER + what, v])) };
    try { await api.saveLockScreen(look); toast('Lock screen saved'); } catch (e) { toast(/** @type {Error} */ (e).message); }
  });
}
