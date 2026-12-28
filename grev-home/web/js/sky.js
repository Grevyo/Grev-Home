// @ts-check
// The sky behind the clock and weather tiles. The sun (and at night the moon) crosses it from left to right, from today's
// sunrise to sunset. Both tiles share one sky and scenery: the weather tile shows the weather in full, the clock a little of it.
// The lock screen has it too, or just the sun and moon over its photos.
import { h, zoomOf } from './ui.js';
import { SCENERY_CHOICE, SEASON_CHOICE, sceneNow, scenery, sceneTurn } from './scenery.js';
import { cloud, dice, fog, moon, moonPhase, rain, snow, stars as starPicture } from './sky-pictures.js';
import { moments } from './sky-moments.js';

/** @typedef {number[]} Rgb */
/** Each sky from the top down to the horizon. @type {Record<string, [Rgb, Rgb]>} */
const GREYS = { day: [[66, 80, 104], [112, 128, 150]], night: [[18, 22, 36], [44, 52, 72]] };
/** The colours of clear skies: at night, as the sun rises and sets, and in the day. @type {Record<string, Record<string, [Rgb, Rgb]>>} */
const MOODS = {
  blue: { night: [[5, 9, 32], [26, 38, 88]], glow: [[50, 52, 122], [226, 122, 78]], day: [[20, 92, 180], [84, 156, 218]] },
  violet: { night: [[14, 7, 40], [62, 36, 106]], glow: [[70, 48, 132], [222, 118, 142]], day: [[46, 88, 186], [140, 168, 228]] },
  teal: { night: [[3, 16, 34], [14, 62, 86]], glow: [[34, 74, 124], [236, 160, 88]], day: [[12, 104, 164], [84, 178, 200]] },
  rose: { night: [[18, 9, 36], [88, 40, 84]], glow: [[58, 38, 104], [226, 92, 100]], day: [[36, 104, 188], [150, 184, 222]] },
  ink: { night: [[3, 5, 16], [18, 26, 56]], glow: [[40, 42, 92], [214, 84, 58]], day: [[16, 76, 156], [70, 140, 206]] },
};
/** What can be chosen about the sky, wherever there is one. @type {import('./tile-look.js').Choice[]} */
export const SKY_CHOICES = [
  SCENERY_CHOICE, SEASON_CHOICE,
  ['mood', 'Sky colours', [['', 'Different each time'], ['blue', 'Blue'], ['violet', 'Violet'], ['teal', 'Sea green'], ['rose', 'Rose'], ['ink', 'Deep dark']]],
  ['stars', 'Stars', [['', 'Different each time'], ['few', 'A few'], ['lots', 'Lots'], ['band', 'The Milky Way'], ['shapes', 'Constellations'], ['off', 'None']]],
  ['moon', 'Moon', [['', 'As it is tonight'], ['full', 'Always full']]],
  ['passing', 'Things passing by', [['', 'Now and then'], ['often', 'Lots'], ['off', 'None']]],
];
// Anything moving makes the tablet draw the whole time, and that's what heats it. So the weather moves for a little while
// after a touch, then rests, with a few seconds' more each minute.
let restAt = 0;
let resting = 0;
/** @param {number} seconds */
function stir(seconds) {
  restAt = Math.max(restAt, Date.now() + seconds * 1000);
  document.documentElement.classList.remove('calm');
  clearTimeout(resting);
  resting = window.setTimeout(() => document.documentElement.classList.add('calm'), restAt - Date.now());
}
stir(30);
addEventListener('pointerdown', () => stir(30), { capture: true, passive: true });
setInterval(() => { if (!document.hidden) stir(5); }, 60 * 1000);
// A tile set to "Often" has another turn in between.
setInterval(() => {
  if (document.hidden) return;
  document.documentElement.classList.add('stir-often');
  setTimeout(() => document.documentElement.classList.remove('stir-often'), 6000);
}, 20 * 1000);

const DAY = 24 * 60;
/** @param {Rgb} a @param {Rgb} b @param {number} t */
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
/** Minutes from `from` to `to`, going forwards. @param {number} from @param {number} to */
const until = (from, to) => (to - from + DAY) % DAY;
/** "2026-12-03T08:01" → minutes since midnight. @param {string | null | undefined} t @param {number} otherwise */
const minutes = (t, otherwise) => (t ? Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16)) : otherwise);

/** @param {number} code a WMO weather code */
function kindOf(code) {
  if (code <= 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 95) return 'storm';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  return code >= 51 ? 'rain' : 'cloudy';
}
/** How hard it's coming down, from 0 to 1. @param {number} code */
const heaviness = (code) => ([51, 56, 61, 71, 77, 80, 85].includes(code) ? 0.25 : [55, 65, 67, 75, 82, 86, 99].includes(code) ? 1 : 0.6);
/** Whether two things on the page overlap, going by the words in the second. @param {DOMRect} a @param {HTMLElement} el */
function covers(a, el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const b = range.getBoundingClientRect();
  return !!b.width && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** How far down the sky the sun or moon is (%), `along` its way across: up quickly, then level, above the clock's time. @param {number} along 0 to 1 */
const height = (along) => 88 - Math.sin(along * Math.PI) ** 0.4 * 72;
const across = (/** @type {number} */ along) => 4 + along * 92;

/** @param {any} report */
function sunToday(report) {
  const today = report && report.days[0];
  const rise = minutes(today && today.sunrise, 7 * 60);
  const set = minutes(today && today.sunset, 19 * 60);
  const date = new Date();
  const now = date.getHours() * 60 + date.getMinutes();
  return { today, rise, set, now, day: now >= rise && now < set };
}

/** @returns {{ el: HTMLElement, paint: (report: any, weather: boolean, look?: Record<string, string>, words?: HTMLElement[]) => void, path: (show: boolean) => void, ends: (report: any) => [string, string][] | null }}
 *   paint: look has the SKY_CHOICES, and words are what the sun and moon fade behind; path: draws the way the sun or moon goes; ends: where that starts and finishes, and when */
export function sky() {
  const stars = h('i', { class: 'stars' });
  const orb = h('i', { class: 'orb' });
  const weatherLayer = h('div');
  const passing = h('div', { class: 'passing' });
  const pass = moments(passing);
  const skyline = h('i', { class: 'skyline' });
  const way = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  way.setAttribute('viewBox', '0 0 100 100');
  way.setAttribute('preserveAspectRatio', 'none');
  // Closer together at the ends, where it's steep.
  const steps = Array.from({ length: 121 }, (_, i) => (i / 120) ** 3 * ((i / 120) * ((i / 120) * 6 - 15) + 10));
  /** @param {number} along */
  const wayTo = (along) => `M${[...steps.filter((s) => s < along), along].map((s) => `${across(s)} ${height(s)}`).join('L')}`;
  way.innerHTML = `<path d="${wayTo(1)}"/><path class="gone"/>`;
  const el = h('div', { class: 'sky' }, stars, way, orb, passing, weatherLayer, skyline);
  let shown = '';
  const drawn = { stars: '', land: '' };
  return {
    el,
    path: (show) => el.classList.toggle('with-way', show),
    ends(report) {
      const { today, day } = sunToday(report);
      if (!today || !today.sunrise || !today.sunset) return null;
      /** @type {[string, string][]} */
      const ends = [['Sunrise', today.sunrise], ['Sunset', today.sunset]];
      return day ? ends : ends.reverse();
    },
    paint(report, weather, look = {}, words = []) {
      const { scene } = look;
      const { rise, set, now, day } = sunToday(report);
      // How long since the last sunrise or sunset, and until the next.
      const since = day ? now - rise : until(set, now);
      const left = day ? set - now : until(now, rise);
      const along = since / (since + left || 1);
      const near = Math.min(since, left);
      const kind = report ? kindOf(report.now.code) : 'clear';
      const dull = kind === 'clear' ? 0 : kind === 'partly' ? 0.15 : 0.8;
      // Each new scenery comes with its own sky, the same on every tile.
      const turn = sceneTurn(scene);
      const roll = dice(turn);
      const mood = MOODS[look.mood] || Object.values(MOODS)[Math.floor(roll() * 5)];
      const time = day ? 'day' : 'night';
      const [top, bottom] = [0, 1].map((i) => {
        const clear = mix(mood.glow[i], mood[time][i], Math.min(1, near / (day ? 75 : 50)));
        return `rgb(${mix(clear, GREYS[time][i], dull).join(' ')})`;
      });
      el.style.background = `linear-gradient(${top}, ${bottom})`;
      const starry = !day && dull < 0.5 && look.stars !== 'off';
      stars.style.opacity = starry ? String(Math.min(1, near / 50)) : '0';
      const sky = starry ? starPicture(turn, look.stars || '') : '';
      if (drawn.stars !== sky) stars.style.backgroundImage = drawn.stars = sky;
      orb.className = day ? 'orb' : 'orb moon';
      orb.style.backgroundImage = day ? '' : moon(look.moon ? 0.5 : moonPhase(Date.now()));
      // Above the clock's text. On the weather tile it stays in the corner, clear of the words.
      orb.style.left = weather ? '88%' : `${across(along)}%`;
      orb.style.top = weather ? '24%' : `${height(along)}%`;
      /** @type {SVGElement} */ (way.lastElementChild).setAttribute('d', wayTo(along));
      el.style.setProperty('--low', String(Math.max(0, 1 - near / 90)));
      orb.style.opacity = dull < 0.5 ? '1' : weather ? '0' : '0.85';
      const picture = scenery(scene, (day ? 0.45 + 0.55 * Math.min(1, near / 75) : 0.4 * Math.max(0, 1 - near / 50)) * (1 - dull * 0.3), look.season);
      if (drawn.land !== picture) skyline.style.backgroundImage = drawn.land = picture;
      const place = () => {
        // Carries on from one tile to the next.
        const left = `${-Math.round(el.getBoundingClientRect().left / zoomOf(el))}px`;
        skyline.style.backgroundPositionX = left;
        stars.style.backgroundPosition = `${left} ${-(el.parentElement ? el.parentElement.offsetTop % 500 : 0)}px`;
        el.style.setProperty('--wide', `${Math.max(1100, el.clientWidth + 40)}px`);
        const shines = orb.getBoundingClientRect();
        el.classList.toggle('behind', words.some((w) => covers(shines, w)));
      };
      if (el.isConnected) place(); else requestAnimationFrame(place); // it's about to be put on the page
      pass(look.animation === 'off' || (look.passing === 'off' && kind !== 'storm') ? null :
        { day, kind, dull, often: look.passing === 'often' || look.animation === 'often', arctic: sceneNow(scene) === 'arctic' });
      const code = report ? report.now.code : 0;
      const looks = `${kind} ${code} ${day} ${Math.floor(Date.now() / 3600000)}`;
      if (shown === looks) return; // the clouds carry on from where they are
      shown = looks;
      el.dataset.weather = kind;
      el.classList.toggle('light', !weather);
      const wind = report ? Math.min(50, report.now.windSpeed || 0) : 8;
      const hard = heaviness(code);
      const wet = kind === 'rain' || kind === 'storm';
      const [white, under] = wet ? ['#8b98ae', '#6f7c94'] : day ? ['#f4f8fd', '#c3d0e2'] : ['#aebbd6', '#76839f'];
      const any = (/** @type {number} */ from, /** @type {number} */ to) => from + Math.random() * (to - from);
      const count = kind === 'clear' || kind === 'fog' ? 0 : kind === 'partly' ? any(2, 4.9) : wet ? any(3, 4.9) : any(4, 5.9);
      const layers = weather ? [0.3, 1] : [0.7];
      weatherLayer.replaceChildren(
        ...Array.from({ length: Math.floor(count * (weather ? 1 : 0.5)) }, () => {
          const [size, seconds] = [any(0.5, 1.5), any(70, 150) / (0.7 + wind / 25)];
          return h('i', { class: 'cloud', style: { top: `${any(-8, 34)}%`, width: `${190 * size}px`, height: `${80 * size * any(0.8, 1.1)}px`, opacity: String(any(0.3, 0.62)),
            backgroundImage: cloud(Math.random, white, under), animationDuration: `${seconds}s`, animationDelay: `${-any(0, seconds)}s` } });
        }),
        ...(wet ? layers.map((near) => h('i', { class: 'rain', style: { backgroundImage: rain(Math.random, 40 + hard * 110, 0.06 + wind / 55, near), animationDuration: `${(2.6 - near - hard * 0.4) * any(0.9, 1.1)}s` } })) : []),
        ...(kind === 'snow' ? layers.map((near) => h('i', { class: 'sway', style: { animationDuration: `${any(7, 12)}s` } }, h('i', { class: 'snow', style: { backgroundImage: snow(Math.random, 35 + hard * 75, near), animationDuration: `${(34 - near * 16) * any(0.85, 1.15)}s` } }))) : []),
        ...(kind === 'fog' ? [h('i', { class: 'fog', style: { backgroundImage: fog(Math.random) } })] : []));
    },
  };
}
