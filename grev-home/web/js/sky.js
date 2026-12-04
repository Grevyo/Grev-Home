// @ts-check
// The sky behind the clock and weather tiles. The sun (and at night the moon) crosses it from left to right, from today's
// sunrise to sunset. Both tiles share one sky and skyline: the weather tile shows the weather in full, the clock a little of it.
import { h } from './ui.js';

/** @typedef {number[]} Rgb */
/** Each sky from the top down to the horizon. @type {Record<string, [Rgb, Rgb]>} */
const SKIES = {
  night: [[5, 9, 32], [26, 38, 88]],
  glow: [[50, 52, 122], [226, 122, 78]],
  day: [[20, 92, 180], [84, 156, 218]],
  grey: [[66, 80, 104], [112, 128, 150]],
  greyNight: [[18, 22, 36], [44, 52, 72]],
};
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
const CLOUDS = /** @type {Record<string, number>} */ ({ clear: 0, partly: 2, fog: 0 });

/** @returns {{ el: HTMLElement, paint: (report: any, weather: boolean) => void }} */
export function sky() {
  const stars = h('i', { class: 'stars' });
  const orb = h('i', { class: 'orb' });
  const weatherLayer = h('div');
  const skyline = h('i', { class: 'skyline' });
  const el = h('div', { class: 'sky' }, stars, orb, weatherLayer, skyline);
  let shown = '';
  return {
    el,
    paint(report, weather) {
      const today = report && report.days[0];
      const rise = minutes(today && today.sunrise, 7 * 60);
      const set = minutes(today && today.sunset, 19 * 60);
      const date = new Date();
      const now = date.getHours() * 60 + date.getMinutes();
      const day = now >= rise && now < set;
      // How long since the last sunrise or sunset, and until the next.
      const since = day ? now - rise : until(set, now);
      const left = day ? set - now : until(now, rise);
      const along = since / (since + left || 1);
      const near = Math.min(since, left);
      const kind = report ? kindOf(report.now.code) : 'clear';
      const dull = kind === 'clear' ? 0 : kind === 'partly' ? 0.15 : 0.8;
      const [top, bottom] = [0, 1].map((i) => {
        const clear = mix(SKIES.glow[i], SKIES[day ? 'day' : 'night'][i], Math.min(1, near / (day ? 75 : 50)));
        return `rgb(${mix(clear, SKIES[day ? 'grey' : 'greyNight'][i], dull).join(' ')})`;
      });
      el.style.background = `linear-gradient(${top}, ${bottom})`;
      stars.style.opacity = day || dull > 0.5 ? '0' : String(Math.min(1, near / 50));
      orb.className = day ? 'orb' : 'orb moon';
      // Above the clock's text. On the weather tile it stays in the corner, clear of the words.
      orb.style.left = weather ? '88%' : `${6 + along * 88}%`;
      orb.style.top = weather ? '24%' : `${38 - Math.sin(along * Math.PI) * 20}%`;
      orb.style.opacity = dull < 0.5 ? '1' : weather ? '0' : '0.85';
      skyline.style.backgroundPositionX = `${-Math.round(el.getBoundingClientRect().left)}px`; // carries on from one tile to the next
      if (shown === kind) return; // the clouds carry on from where they are
      shown = kind;
      el.dataset.weather = kind;
      el.classList.toggle('light', !weather);
      weatherLayer.replaceChildren(
        ...Array.from({ length: Math.min(CLOUDS[kind] ?? 5, weather ? 5 : 2) }, (_, i) => h('i', { class: 'cloud', style: {
          top: `${[6, 30, 0, 22, 12][i]}%`, scale: String([1, 0.7, 1.3, 0.9, 0.6][i]), animationDuration: `${[90, 120, 75, 105, 135][i]}s`, animationDelay: `${[-20, -75, -55, -5, -100][i]}s` } })),
        ...(['rain', 'snow', 'fog'].includes(kind) ? [h('i', { class: kind })] : []),
        ...(kind === 'storm' ? [h('i', { class: 'rain' }), ...(weather ? [h('i', { class: 'lightning' })] : [])] : []));
    },
  };
}
