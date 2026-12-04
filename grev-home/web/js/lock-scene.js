// @ts-check
// The lock screen's background and clock, and choosing how they look.
import { api } from './api.js';
import { h, avatar, toast } from './ui.js';
import { state } from './main.js';
import { SCENERY_CHOICE } from './scenery.js';
import { sky } from './sky.js';
import { EVERY_CHOICE, ORDER_CHOICE, PHOTOS_CHOICE, slides } from './slides.js';
import { chooseLook, dress } from './tile-look.js';
import { CLOCK_FACES, writeClock } from './tiles.js';

/** @typedef {import('./tile-look.js').Choice} Choice */
/** @type {[string, string][]} */
const SHOW = [['', 'Show'], ['off', 'Hide']];
/** @param {Record<string, string>} look @returns {Choice[]} */
const choicesFor = (look) => [
  ['behind', 'Background', [['photos', 'Photos'], ['scene', 'Sky and scenery'], ['plain', 'Plain']]],
  .../** @type {Choice[]} */ (look.behind === 'scene' ? [SCENERY_CHOICE] : look.behind === 'plain' ? [] : [
    PHOTOS_CHOICE, EVERY_CHOICE, ORDER_CHOICE, ['videos', 'Videos', [['', 'Play (muted)'], ['off', 'Leave out']]],
    ['dim', 'Photo brightness', [['', 'Standard'], ['bright', 'Brighter'], ['dark', 'Darker']]]]),
  ['sun', 'Sun and moon', SHOW],
  ...CLOCK_FACES,
  ['weather', 'Weather', SHOW],
  ['plans', 'What’s coming up', SHOW],
];

/**
 * @param {HTMLElement} screen the lock screen, which is dressed to match
 * @param {HTMLElement} weather its line of weather
 */
export function lockScene(screen, weather) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  /** Null until it has loaded. @type {Record<string, string> | null} */
  let look = null;
  /** @type {any} */
  let report = null;
  let night = false;
  const photos = slides((showing) => screen.classList.toggle('photos', showing));
  const scene = sky();
  const time = h('div', { class: 'time' });
  const date = h('div', { class: 'date' });
  const clock = h('div', { class: 'lock-clock' }, time, date, weather);
  const tick = () => writeClock(time, date, look || {}, status.timeFormat);
  const paint = () => {
    if (!look) return;
    const behind = look.behind || 'photos';
    if (behind === 'photos' && !night) photos.play(look, !look.videos);
    else { photos.pause(); screen.classList.remove('photos'); }
    screen.dataset.dim = look.dim || '';
    screen.classList.toggle('with-scene', behind === 'scene');
    screen.classList.toggle('with-sun', behind === 'scene' || !look.sun);
    screen.classList.toggle('no-sun', !!look.sun);
    screen.classList.toggle('no-plans', !!look.plans);
    weather.hidden = !!look.weather;
    time.dataset.face = look.face || '';
    dress(clock, look);
    scene.path(!look.sun);
    scene.paint(report, false, look.scene);
    tick();
  };
  screen.append(photos.el, scene.el);
  const timer = setInterval(paint, 60 * 1000); // the sun moves, and the scenery changes
  return {
    clock, tick,
    /** @param {Record<string, string>} next */
    restyle(next) { look = next; paint(); },
    /** @param {any} latest */
    weather(latest) { report = latest; paint(); },
    /** @param {boolean} is */
    night(is) { night = is; paint(); },
    stop() { clearInterval(timer); photos.stop(); },
  };
}

/** How the family has it. Photos could be turned off in Display before there was more to choose. @returns {Promise<Record<string, string>>} */
export async function lockLook() {
  const look = await api.lockScreen();
  const { appearance } = /** @type {NonNullable<typeof state.status>} */ (state.status);
  return look.behind || !appearance || appearance.photoFrame ? look : { behind: 'plain', ...look };
}

/** Change how the lock screen looks, seeing it change. */
export async function editLockScreen() {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  let look = await lockLook().catch(() => /** @type {Record<string, string>} */ ({}));
  const weather = h('div', { class: 'weather-line' });
  const screen = h('div', { class: 'screen lock center' });
  const scene = lockScene(screen, weather);
  screen.append(h('div', { class: 'muted', style: { fontSize: '24px' } }, status.household || 'Grev Home'), scene.clock,
    h('div', { class: 'members' }, ...status.members.map((m) => h('span', { class: 'member' }, avatar(m, true), m.name))));
  const behind = h('div', { class: 'lock-trial' }, screen);
  document.body.append(behind);
  scene.restyle(look);
  api.weather().then((report) => {
    if (report) weather.textContent = `${report.now.icon}  ${Math.round(report.now.temperature)}°  ${report.now.summary}`;
    scene.weather(report);
  }).catch(() => {});
  const timer = setInterval(scene.tick, 1000);
  let changed = false;
  chooseLook(screen, { name: 'Lock screen', look, size: '', own: choicesFor, only: ['text', 'font', 'align'] }, (next) => {
    changed = true;
    // Reset goes back to photos, even if they were turned off in Display.
    look = next.behind ? next : { behind: 'photos', ...next };
    scene.restyle(look);
  }, async () => {
    clearInterval(timer);
    scene.stop();
    behind.remove();
    if (!changed) return;
    try { await api.saveLockScreen(look); toast('Lock screen saved'); } catch (e) { toast(/** @type {Error} */ (e).message); }
  });
}
