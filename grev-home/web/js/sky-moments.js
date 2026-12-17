// @ts-check
// Things that cross the sky now and then (sky.js): a twinkle, a shooting star, birds, a balloon. Each is drawn as it's
// needed and taken away after, and there's only ever one at a time, with a long rest after it: anything moving heats the tablet.
import { h } from './ui.js';

/** @typedef {{ day: boolean, kind: string, dull: number, often: boolean, arctic: boolean }} Sky */
const any = (/** @type {number} */ from, /** @type {number} */ to) => from + Math.random() * (to - from);
/** @template T @param {T[]} list */
const one = (list) => list[Math.floor(Math.random() * list.length)];

/** Puts a drawing in the sky, out of sight until it moves. @param {HTMLElement} layer @param {number} w @param {number} high @param {string} inside */
function drawing(layer, w, high, inside) {
  const el = h('i', { class: 'moment', style: { width: `${w}px`, height: `${high}px` } });
  el.innerHTML = `<svg viewBox="0 0 ${w} ${high}">${inside}</svg>`;
  layer.append(el);
  return el;
}
/** When the last of what's crossing any of the skies will be gone. */
let ends = 0;
/** When the next can come. */
let next = 0;
/** Moves it, then takes it away. @param {HTMLElement} el @param {Keyframe[]} frames @param {number} seconds @param {string} [easing] */
function run(el, frames, seconds, easing = 'linear') {
  ends = Math.max(ends, Date.now() + seconds * 1000);
  const move = el.animate(frames, { duration: seconds * 1000, easing });
  move.onfinish = move.oncancel = () => el.remove();
}
const at = (/** @type {number} */ x, /** @type {number} */ y, more = '') => `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px) ${more}`;
/** Across from one side to the other, a little up or down on the way. @param {HTMLElement} el @param {number} w @param {number} y @param {number} rise @param {number} seconds @param {number} [size] */
function cross(el, w, y, rise, seconds, size = 1) {
  const right = Math.random() < 0.5;
  const ends = right ? [-160, w + 60] : [w + 60, -160];
  const face = `scale(${right ? size : -size}, ${size})`;
  run(el, [0, 0.33, 0.66, 1].map((t) => ({ opacity: 1, transform: at(ends[0] + (ends[1] - ends[0]) * t, y - rise * t + any(-8, 8), face) })), seconds);
}
/** Blown past on the wind. @param {HTMLElement} layer @param {number} w @param {number} high @param {string[]} colours @param {(colour: string) => string} draw */
function blown(layer, w, high, colours, draw) {
  const right = Math.random() < 0.5 ? 1 : -1;
  for (let i = Math.ceil(any(2, 8)); i; i--) {
    const el = drawing(layer, 16, 16, draw(one(colours)));
    const [x, y, size, turn, drop] = [(right > 0 ? 0 : w) + any(-80, 20) * right, any(0, high * 0.6), any(0.5, 1), any(200, 700), any(0.2, 0.5)];
    run(el, [0, 0.25, 0.5, 0.75, 1].map((t) => ({ opacity: t === 1 ? 0 : 1, transform: at(x + right * t * w, y + t * high * drop + Math.sin(t * 9 + i) * 16, `rotate(${(t * turn).toFixed(0)}deg) scale(${size})`) })), any(6, 12), 'ease-in-out');
  }
}

/** @type {Record<string, (layer: HTMLElement, w: number, high: number) => void>} */
const MOMENTS = {
  twinkle(layer, w, high) {
    const size = any(0.45, 1);
    const el = drawing(layer, 20, 20, '<path fill="#fff" d="M10 0l1.3 8.7L20 10l-8.7 1.3L10 20l-1.3-8.7L0 10l8.7-1.3z"/>');
    const [x, y, turn] = [any(0, w), any(0, high * 0.6), any(0, 45)];
    const put = (/** @type {number} */ s) => at(x, y, `rotate(${turn}deg) scale(${s * size})`);
    run(el, [{ opacity: 0, transform: put(0.2) }, { opacity: any(0.6, 1), transform: put(1) }, { opacity: 0, transform: put(0.2) }], any(0.9, 2.2), 'ease-in-out');
  },
  shooting(layer, w, high) {
    for (let i = Math.random() < 0.15 ? 3 : 1; i; i--) {
      const el = drawing(layer, 150, 4, '<defs><linearGradient id="shot"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><path d="M0 2L150 .6v2.8z" fill="url(#shot)"/>');
      const [x, y, turn, far, long] = [any(0, w * 0.8), any(0, high * 0.35), any(12, 48) + (Math.random() < 0.5 ? 90 : 0), any(160, 420), any(0.4, 1)];
      const put = (/** @type {number} */ go) => at(x + Math.cos((turn * Math.PI) / 180) * go, y + Math.sin((turn * Math.PI) / 180) * go, `rotate(${turn}deg) scaleX(${long})`);
      run(el, [{ opacity: 0, transform: put(0) }, { opacity: 1, transform: put(far * 0.3) }, { opacity: 0, transform: put(far) }], any(0.5, 1.1), 'ease-out');
    }
  },
  satellite: (layer, w, high) => cross(drawing(layer, 4, 4, '<circle cx="2" cy="2" r="1.4" fill="#fff"/>'), w, any(10, high * 0.5), any(-60, 60), any(16, 30)),
  nightPlane: (layer, w, high) => cross(drawing(layer, 34, 10, '<path d="M2 5h28" stroke="#3b4a78" stroke-width="2.5" stroke-linecap="round"/><circle cx="31" cy="5" r="1.8" fill="#ff6b6b"/><circle cx="4" cy="5" r="1.5" fill="#fff"/><circle cx="17" cy="7" r="1.5" fill="#7dffa8"/>'), w, any(16, high * 0.4), any(-30, 50), any(18, 30), any(0.6, 1)),
  plane: (layer, w, high) => cross(drawing(layer, 150, 24, '<defs><linearGradient id="trail"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".7"/></linearGradient></defs><path d="M0 13h112v2H0z" fill="url(#trail)"/><path fill="#f4f7fc" d="M108 5l7 6h24q9 0 11 3q-3 3-11 3h-33z"/><path fill="#c9d4e6" d="M122 14l-11 9h5l16-9z"/>'), w, any(10, high * 0.35), any(-20, 60), any(16, 28), any(0.5, 0.9)),
  birds(layer, w, high) {
    const scattered = Math.random() < 0.5;
    const flock = Array.from({ length: Math.floor(any(1, 10)) }, (_, i) => {
      const [x, y] = scattered ? [any(8, 130), any(8, 54)] : [124 - Math.ceil(i / 2) * 15, 30 + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * 6]; // or in a V
      const size = any(4, 7);
      return `<path d="M${x - size} ${y - size * 0.5}Q${x - size * 0.4} ${y - size * 0.7} ${x} ${y}Q${x + size * 0.4} ${y - size * 0.7} ${x + size} ${y - size * 0.5}"/>`;
    }).join('');
    cross(drawing(layer, 140, 60, `<g fill="none" stroke="#22304f" stroke-opacity=".75" stroke-width="1.8" stroke-linecap="round">${flock}</g>`), w, any(0, high * 0.45), any(-30, 50), any(14, 30), any(0.6, 1.1));
  },
  balloon(layer, w, high) {
    const [a, b] = one([['#e2574c', '#f6c945'], ['#3f8fd2', '#f4f4f4'], ['#8e5bc0', '#f39ac1'], ['#3aa876', '#f6e27a'], ['#ef8b3a', '#3c6fb4'], ['#f2698e', '#8fd3f0']]);
    const el = drawing(layer, 44, 62, `<path fill="${a}" d="M22 1c14 0 20 10 20 20c0 11-10 20-15 25h-10C12 41 2 32 2 21C2 11 8 1 22 1z"/><path fill="${b}" d="M22 1c6 0 9 10 9 20c0 11-4 20-6 25h-6c-2-5-6-14-6-25C13 11 16 1 22 1z"/><path stroke="#5b4636" d="M17 46l1 8M27 46l-1 8"/><rect x="16" y="53" width="12" height="8" rx="2" fill="#8a5a34"/>`);
    cross(el, w, any(high * 0.12, high * 0.45), any(-10, high * 0.25), any(45, 80), any(0.5, 1.1));
  },
  bats: (layer, w, high) => cross(drawing(layer, 120, 56, Array.from({ length: Math.ceil(any(1, 6)) }, () => `<path transform="translate(${any(0, 92).toFixed(0)} ${any(0, 40).toFixed(0)})" fill="#0b0f22" d="M0 4q5-5 9 0l1-3l1.5 2l1.5-2l1 3q4-5 9 0q-5 0-6 5q-3-2-5.5 2q-2.5-4-5.5-2q-1-5-6-5z"/>`).join('')), w, any(6, high * 0.45), any(-30, 50), any(7, 13), any(0.8, 1.2)),
  santa: (layer, w, high) => cross(drawing(layer, 150, 44, `<g fill="#10162e"><path d="M6 20q2 14 12 14h22q8 0 8-12l-10 4h-14q-10 0-14-9z"/><circle cx="28" cy="14" r="7"/><path d="M22 10q8-10 16 2z"/>${[70, 98, 126].map((x) => `<path d="M${x} 24h14l4-9l3 1l-2 11l-3 2l2 7h-2l-4-7h-7l-4 7h-2l2-9z"/><path stroke="#10162e" stroke-width="1.2" d="M${x + 17} 14l-3-7M${x + 19} 14l3-7"/>`).join('')}<path stroke="#10162e" stroke-width="1.5" fill="none" d="M6 38h44q6 0 6-5M48 24L140 20"/></g><circle cx="148" cy="17" r="2" fill="#ff5a4d"/>`), w, any(8, high * 0.3), any(20, 70), any(13, 20), any(0.7, 1)),
  firework(layer, w, high) {
    const colour = one(['#ffd34d', '#ff7a7a', '#7ad0ff', '#9dff9a', '#e29bff', '#ffffff', '#ffb066']);
    const [x, y, size, sparks] = [any(30, w - 30), any(20, high * 0.5), any(0.6, 1.4), Math.round(any(14, 26))];
    const el = drawing(layer, 120, 120, Array.from({ length: sparks }, (_, i) => {
      const [turn, far] = [(i / sparks) * Math.PI * 2, any(38, 58)];
      return `<path stroke="${colour}" stroke-width="1.6" stroke-linecap="round" d="M${60 + Math.cos(turn) * far * 0.45} ${60 + Math.sin(turn) * far * 0.45}L${60 + Math.cos(turn) * far} ${60 + Math.sin(turn) * far}"/>`;
    }).join(''));
    run(el, [{ opacity: 0, transform: at(x - 60, y - 60, 'scale(0.05)') }, { opacity: 1, transform: at(x - 60, y - 60, `scale(${size * 0.8})`), offset: 0.3 }, { opacity: 0, transform: at(x - 60, y - 42, `scale(${size})`) }], any(1.4, 2.2), 'ease-out');
  },
  leaves: (layer, w, high) => blown(layer, w, high, ['#c96a2b', '#d99a34', '#a8452c', '#8a6a2f'], (c) => `<path fill="${c}" stroke="${c}" d="M1 9q2-9 14-8q0 11-10 11zM1 13l6-6"/>`),
  petals: (layer, w, high) => blown(layer, w, high, ['#ffc4d8', '#ffdbe6', '#f9a9c5'], (c) => `<path fill="${c}" d="M2 8q1-7 8-7q4 5 0 10q-6 2-8-3z"/>`),
  seeds: (layer, w, high) => blown(layer, w, high, ['#ffffff'], (c) => `<path stroke="${c}" stroke-width=".8" opacity=".85" d="M8 15V1M8 7L3 2M8 7L13 2M8 7L1 5M8 7l7-2"/>`),
  rainbow(layer, w, high) {
    const el = drawing(layer, 400, 210, ['#e8574f', '#f2994a', '#f2d24a', '#5fc27a', '#4a9fe8', '#7a6be0'].map((c, i) => `<path d="M${8 + i * 7} 210A${192 - i * 7} ${192 - i * 7} 0 0 1 ${392 - i * 7} 210" fill="none" stroke="${c}" stroke-width="7"/>`).join(''));
    const size = Math.max(0.5, (high / 210) * any(0.8, 1.2));
    el.style.transformOrigin = '0 0';
    const put = at(any(0, Math.max(1, w - 400 * size)), high - 210 * size, `scale(${size})`);
    run(el, [0, 0.38, 0.38, 0].map((opacity, i) => ({ opacity, transform: put, offset: [0, 0.25, 0.75, 1][i] })), any(30, 60));
  },
  aurora(layer, w, high) {
    const [a, b] = one([['#4dffb0', '#6f7bff'], ['#5dffd2', '#c06bff'], ['#8dff7a', '#3fc7ff']]);
    const top = `M0 ${any(40, 80)}${Array.from({ length: 6 }, (_, i) => `Q${i * 70 + 35} ${any(5, 100)} ${i * 70 + 70} ${any(35, 80)}`).join('')}`;
    const el = drawing(layer, 420, 180, `<defs><linearGradient id="aurora" x2="0" y2="1"><stop offset="0" stop-color="${b}" stop-opacity="0"/><stop offset=".55" stop-color="${a}" stop-opacity=".5"/><stop offset="1" stop-color="${a}" stop-opacity="0"/></linearGradient></defs><path d="${top}V180H0z" fill="url(#aurora)"/>`);
    el.style.transformOrigin = '0 0';
    run(el, [0, 0.7, 0.4, 0.75, 0].map((opacity, i) => ({ opacity, transform: at(-i * w * 0.04, 0, `scale(${(w / 420) * 1.2}, ${(high / 180) * 0.8})`) })), any(25, 50), 'ease-in-out');
  },
  lightning(layer, w, high) {
    let [x, y, bolt, fork] = [any(20, 80), 0, '', ''];
    bolt = `M${x} 0`;
    while (y < 190) {
      x += any(-20, 20);
      y += any(14, 34);
      bolt += `L${x.toFixed(0)} ${y.toFixed(0)}`;
      if (Math.random() < 0.3) fork += `M${x.toFixed(0)} ${y.toFixed(0)}l${any(-26, 26).toFixed(0)} ${any(16, 30).toFixed(0)}l${any(-12, 12).toFixed(0)} ${any(10, 24).toFixed(0)}`;
    }
    const twice = Math.random() < 0.5 ? 1 : 0;
    const flash = h('i', { class: 'moment flash' });
    layer.append(flash);
    run(flash, [0, any(0.3, 0.6), 0.05, twice * 0.35, 0].map((opacity) => ({ opacity })), 0.6);
    if (Math.random() < 0.3) return; // just a flash, behind the clouds
    const el = drawing(layer, 100, 200, `<g fill="none" stroke="#f2f6ff" stroke-linejoin="round"><path d="${bolt}" stroke-width="2.6"/><path d="${fork}" stroke-width="1.2"/></g>`);
    el.style.transformOrigin = '0 0';
    const put = at(any(0, w - 100), 0, `scale(${(high * 0.8) / 200})`);
    run(el, [1, 0.3, twice || 0.2, 0].map((opacity) => ({ opacity, transform: put })), 0.7);
  },
};

/** What could cross this sky today, and how likely each is. @param {Sky} sky @returns {[string, number][]} */
function possible({ day, kind, dull, arctic }) {
  const now = new Date();
  const date = (now.getMonth() + 1) * 100 + now.getDate();
  const autumn = date >= 915 && date <= 1130;
  if (kind === 'storm') return [['lightning', 1]];
  if (dull > 0.5) return !day ? [] : kind === 'rain' ? [['rainbow', 1], ['birds', 3]] : kind === 'cloudy' ? [['birds', 4], ['plane', 1], ['leaves', autumn ? 4 : 0]] : [];
  if (day) return [['birds', 30], ['plane', 13], ['balloon', 14], ['leaves', autumn ? 26 : 0], ['petals', date >= 315 && date < 601 ? 22 : 0], ['seeds', date >= 601 && date < 915 ? 14 : 0]];
  return [['twinkle', 64], ['shooting', 13], ['satellite', 8], ['nightPlane', 8], ['aurora', arctic ? 22 : 1.5], ['bats', date >= 1015 && date <= 1101 ? 26 : 2],
    ['santa', date >= 1218 && date <= 1225 ? 8 : 0], ['firework', [101, 1105, 1231].includes(date) ? 90 : 0]];
}

/** @param {HTMLElement} layer the part of the sky they're in @returns {(sky: Sky | null) => void} said again as the sky changes, each minute or so; they stop if it isn't, or for null */
export function moments(layer) {
  /** @type {Sky | null} */
  let sky = null;
  let until = 0;
  let timer = 0;
  const wait = () => { timer = window.setTimeout(look, (sky && sky.often ? any(1.5, 6) : any(5, 20)) * 1000); };
  function look() {
    timer = 0;
    if (!sky || Date.now() > until) return;
    const root = document.documentElement.classList;
    const [w, high] = [layer.clientWidth, layer.clientHeight];
    // Not while nobody can see it, it's being changed, or the screen is kept still.
    if (w && high && Date.now() > next && !document.hidden && !root.contains('reduce-motion') && !root.contains('still') && !layer.closest('.night, .editing') && !document.querySelector('.look-layer')) {
      const list = possible(sky);
      let pick = Math.random() * list.reduce((sum, [, n]) => sum + n, 0);
      const found = list.find(([, n]) => { pick -= n; return pick < 0; });
      if (found) {
        const began = Date.now();
        MOMENTS[found[0]](layer, w, high);
        // Seven times as long as it took, or straight after if they've asked for lots.
        next = ends + (sky.often ? 1000 : Math.max(12000, (ends - began) * 7));
      }
    }
    wait();
  }
  return (now) => {
    sky = now;
    until = Date.now() + 90000;
    if (now && !timer) wait();
  };
}
