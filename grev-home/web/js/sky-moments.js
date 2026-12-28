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

// A winding path in the upper sky. Keep it relative to the layer, including
// in small tiles and on tablets with the interface zoomed in.
/** @param {HTMLElement} layer @param {number} w @param {number} high
 * @param {string} art @param {number} duration @param {number} [slope]
 * @param {{ art: string, origin: string, fold: (size: number) => string, by: number, beat: number }} [wings] drawn behind the rest. They're a
 *   picture of their own: moving part of a drawing has the whole page laid out again for every frame. */
function glide(layer, w, high, art, duration, slope = 0, wings) {
  const el = drawing(layer, 80, 64, art);
  if (wings) {
    const pair = h('i', { class: 'wings', style: { transformOrigin: wings.origin } });
    pair.innerHTML = `<svg viewBox="0 0 80 64">${wings.art}</svg>`;
    el.prepend(pair);
    pair.animate([1, wings.by, 1].map((size) => ({ transform: wings.fold(size) })),
      { duration: wings.beat, iterations: duration * 1000 / wings.beat, easing: 'ease-in-out' });
  }
  const right = Math.random() > .5;
  const size = Math.min(1.45, high / 180, w / 300);
  const base = high * any(.22, .38);
  const frames = Array.from({ length: 17 }, (_, i) => {
    const t = i / 16;
    const x = -80 + (right ? t : 1 - t) * (w + 160);
    const y = base + high * (slope * (t - .5) + Math.sin(3 * Math.PI * t) * .065);
    const turn = Math.cos(3 * Math.PI * t) * 9;
    return { opacity: 1, transform: at(x - 40, y - 32, `scale(${right ? size : -size},${size}) rotate(${turn}deg)`) };
  });
  run(el, frames, duration);
}

/** @param {HTMLElement} layer @param {number} w @param {number} high @param {boolean} night */
function floatUp(layer, w, high, night) {
  const x = any(.15, .85) * w;
  for (let i = 0; i < 5; i++) {
    const colour = one(night ? ['#ffe693', '#fff6ad', '#cafc87'] : ['#a1fffa', '#ffc7fa', '#faffff']);
    const art = night
      ? `<g fill="${colour}"><circle cx="12" cy="12" r="11" opacity=".16"/><circle cx="12" cy="12" r="5" opacity=".32"/><circle cx="12" cy="12" r="2"/></g>`
      : `<circle cx="12" cy="12" r="10" fill="#fff" fill-opacity=".11" stroke="${colour}"/><path d="M5 11Q6 6 11 5" fill="none" stroke="white" stroke-width="2" stroke-linecap="round"/>`;
    const el = drawing(layer, 24, 24, art);
    const start = x + any(-.12, .12) * w;
    const rise = any(.32, .68);
    run(el, [0, .15, .3, .45, .6, .75, 1].map((t, j) => ({
      opacity: t === 0 || t === 1 ? 0 : night && j % 2 ? .25 : .95,
      transform: at(start + Math.sin(i + t * 8) * 32, high * (.75 - rise * t), `scale(${.5 + i / 7})`),
    })), any(4, 9), 'ease-in-out');
  }
}

/** @type {Record<string, (layer: HTMLElement, w: number, high: number) => void>} */
const MOMENTS = {
  kite: (layer, w, high) => glide(layer, w, high, `
    <path d="M42 41Q35 63 22 51T2 57" stroke="#fff4cf" stroke-width="1.5" fill="none"/>
    <path d="M13 43l8 12-12-3zM31 48l10 12-12-2z" fill="#ff8674"/>
    <g transform="rotate(17 47 24)"><path fill="#ff645e" d="M47 1L68 16 47 46 26 16Z"/>
    <path fill="#ffd455" d="M47 1V16H26ZM47 16H68L47 46Z"/>
    <path d="M47 1V46M26 16H68" stroke="#fff7cc"/></g>`, 13, -.18),
  airship: (layer, w, high) => glide(layer, w, high, `
    <path fill="#d85b53" d="M19 32L3 13v38Z"/><rect x="34" y="40" width="22" height="9" rx="4" fill="#4c5873"/>
    <ellipse cx="44" cy="30" rx="34" ry="16" fill="#ffdd9e"/><path fill="#f5765b" d="M10 30Q42 14 78 30Q42 46 10 30"/>
    <path d="M39 45h4m4 0h4" stroke="#fff1b3" stroke-width="3"/>`, 19),
  glider: (layer, w, high) => glide(layer, w, high, `
    <path fill="#fff7dc" d="M2 7L78 26 15 48 23 30Z"/><path fill="#9dbddc" d="M23 30L78 26 33 36 30 55Z"/>
    <path fill="#dfebff" d="M78 26L30 55 33 36Z"/>`, 8, .18),
  butterfly: (layer, w, high) => glide(layer, w, high, '', 7, 0, { origin: '39px 33px', fold: (size) => `rotate(-35deg) scaleX(${size}) rotate(35deg)`, by: 0.28, beat: 330, art: `
    <g transform="translate(39 33) rotate(-35) scale(.7)" stroke="#4b365a" stroke-width="3">
      <path fill="#ff9d35" d="M0 0C-47 -65 -41 2 -16 1C-44 17 -12 42 0 6C12 42 44 17 16 1C41 2 47 -65 0 0Z"/>
      <path fill="none" d="M-8 -16Q0 -14 0 10V0Q0 -14 8 -16"/>
      <g fill="#fff5c2" stroke="none"><circle cx="-20" cy="-12" r="5"/><circle cx="20" cy="-12" r="5"/></g>
    </g>` }),
  bee: (layer, w, high) => glide(layer, w, high, `
    <ellipse cx="42" cy="36" rx="20" ry="12" fill="#ffca34"/>
    <path d="M34 25Q28 36 34 47M45 25Q39 36 45 47" fill="none" stroke="#433352" stroke-width="5"/>
    <circle cx="55" cy="34" r="2.5" fill="#433352"/>`, 6, 0, { origin: '38px 32px', fold: (size) => `scaleY(${size})`, by: 0.32, beat: 130,
    art: '<g fill="#efffff" opacity=".85"><ellipse cx="29" cy="23" rx="10" ry="13"/><ellipse cx="42" cy="22" rx="8" ry="11"/></g>' }),
  rocket: (layer, w, high) => glide(layer, w, high, `
    <g transform="rotate(-23 40 32)"><path d="M27 25L0 32 27 39" fill="#ff9238"/><path d="M29 29L12 32 29 35" fill="#ffe989"/>
    <path d="M50 32L22 12 27 32 22 52Z" fill="#ff5879"/><path fill="#edf5ff" d="M28 25Q58 12 78 32Q58 52 28 39Z"/>
    <circle cx="54" cy="32" r="7" stroke="#566895" stroke-width="3" fill="#66dafa"/></g>`, 6, -.36),
  owl: (layer, w, high) => glide(layer, w, high, `
    <path fill="#9f7470" d="M25 14L35 21H48L58 14Q64 53 42 53T25 14"/>
    <g fill="#ffe5a1"><circle cx="35" cy="31" r="8"/><circle cx="49" cy="31" r="8"/></g>
    <g fill="#24213e"><circle cx="37" cy="31" r="4"/><circle cx="51" cy="31" r="4"/></g><path fill="#ffab50" d="M38 37h8l-4 6z"/>`, 10, 0, { origin: '41px 37px', fold: (size) => `scaleY(${size})`, by: 0.32, beat: 750,
    art: '<path fill="#6b5163" d="M41 31Q18 8 1 18Q16 49 42 40Q67 53 79 18Q61 10 41 31"/>' }),
  lantern(layer, w, high) {
    const el = drawing(layer, 40, 56, '<path fill="#ff8760" d="M7 47Q-9 1 20 1T33 47Z"/><path fill="#ffce61" d="M15 47Q5 1 20 1T25 47Z"/><ellipse cx="20" cy="47" rx="13" ry="4" fill="#fff7bb"/>');
    const x = any(.16, .77) * w;
    run(el, [0,.25,.5,.75,1].map(t => ({ opacity: t === 0 || t === 1 ? 0 : .92,
      transform: at(x + 45 * t, high * (.68 - .64 * t), `rotate(${6 * Math.sin(t * 8)}deg) scale(${.82 - t * .38})`) })), 12);
  },
  constellation(layer, w, high) {
    const points = [[4,14],[31,18],[57,32],[80,30],[119,17],[114,48],[86,53]];
    const el = drawing(layer, 125, 60, `<path d="M4 14L31 18 57 32 80 30 119 17 114 48 86 53 80 30" fill="none" stroke="#bbdeff" opacity=".45"/>
      ${points.map(([x,y]) => `<circle cx="${x}" cy="${y}" r="2.6" fill="#fff8d6"/>`).join('')}`);
    const x = any(0, Math.max(1, w - 140));
    run(el, [0,.85,.9,0].map((opacity,i) => ({ opacity, transform: at(x + i * 3, high * .12, `rotate(${i * 3}deg)`) })), 7);
  },
  bubbles: (layer, w, high) => floatUp(layer, w, high, false),
  fireflies: (layer, w, high) => floatUp(layer, w, high, true),
  flurry: (layer, w, high) => blown(layer, w, high, ['#fff', '#c0edff'], c => `<path stroke="${c}" stroke-width="1.5" stroke-linecap="round" d="M8 1V15M2 4L14 12M2 12L14 4M5 2L8 5 11 2M5 14L8 11 11 14"/>`),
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
  if (kind === 'snow') return [['flurry', 1]];
  if (dull > 0.5) {
    if (!day) return kind === 'cloudy' ? [['owl', 2], ['nightPlane', 1]] : [];
    if (kind === 'rain') return [['rainbow', 1], ['birds', 3]];
    return kind === 'cloudy' ? [['birds', 4], ['plane', 1], ['leaves', autumn ? 4 : 0], ['kite', 2], ['airship', 2], ['glider', 2]] : [];
  }
  if (day) return [['birds', 24], ['plane', 11], ['balloon', 14], ['kite', 12], ['airship', 9], ['glider', 10], ['bubbles', 9],
    ['butterfly', date >= 301 && date < 1101 ? 12 : 0], ['bee', date >= 401 && date < 1001 ? 10 : 0],
    ['leaves', autumn ? 26 : 0], ['petals', date >= 315 && date < 601 ? 22 : 0], ['seeds', date >= 601 && date < 915 ? 14 : 0]];
  return [['twinkle', 32], ['shooting', 13], ['satellite', 8], ['nightPlane', 8], ['aurora', arctic ? 22 : 1.5], ['bats', date >= 1015 && date <= 1101 ? 26 : 2],
    ['owl', 9], ['rocket', 7], ['lantern', 9], ['constellation', 13], ['fireflies', date >= 501 && date < 1001 ? 12 : 0],
    ['santa', date >= 1218 && date <= 1225 ? 8 : 0], ['firework', [101, 1105, 1231].includes(date) ? 90 : 0]];
}

/** @param {HTMLElement} layer the part of the sky they're in @returns {(sky: Sky | null) => void} said again as the sky changes, each minute or so; they stop if it isn't, or for null */
export function moments(layer) {
  /** @type {Sky | null} */
  let sky = null;
  let previous = '';
  let until = 0;
  let timer = 0;
  const wait = () => { timer = window.setTimeout(look, (sky && sky.often ? any(1.5, 6) : any(5, 20)) * 1000); };
  function look() {
    timer = 0;
    if (!sky || Date.now() > until) return;
    const root = document.documentElement.classList;
    const [w, high] = [layer.clientWidth, layer.clientHeight];
    // Not while nobody can see it, it's being changed, or the screen is kept still.
    if (w && high && Date.now() > next && !document.hidden &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches && !root.contains('reduce-motion') && !root.contains('still') && !layer.closest('.night, .editing') &&
        !document.querySelector('.look-layer, #welcome, #sleep.on, #overlay:not(:empty)')) {
      const choices = possible(sky).filter(([, weight]) => weight > 0);
      const list = choices.length > 1 ? choices.filter(([name]) => name !== previous) : choices;
      let pick = Math.random() * list.reduce((sum, [, n]) => sum + n, 0);
      const found = list.find(([, n]) => { pick -= n; return pick < 0; });
      if (found) {
        const began = Date.now();
        previous = found[0];
        MOMENTS[previous](layer, w, high);
        // Seven times as long as it took, or straight after if they've asked for lots.
        next = ends + (sky.often ? 1000 : Math.max(12000, (ends - began) * 7));
      }
    }
    wait();
  }
  return (now) => {
    sky = now;
    until = Date.now() + 90000;
    if (!now) {
      clearTimeout(timer);
      timer = 0;
      layer.replaceChildren();
    } else if (!timer) wait();
  };
}
