// @ts-check
// The sceneries along the bottom of the sky (sky.js): drawn here, darker as the day ends, with the lights on at night.
// Each is drawn from a number, so the same place is never laid out the same way twice: other hills, houses and trees.
import { dice, once, picture } from './sky-pictures.js';

const W = 1200;
const H = 200;
/** @typedef {{ c: (colour: string) => string, lit: boolean }} Light c: a colour as it is in this light; lit: the lights are on */

/** Which drawing of a scenery this is. */
let seed = 0;
/** Always the same "random" number for the same place in the same drawing, 0 to 1. @param {number} n */
const some = (n) => { const x = Math.sin(n * 127.1 + 311.7 + seed * 78.233) * 43758.5453; return x - Math.floor(x); };
/** One of these, for this drawing. @template T @param {T[]} list @param {number} n */
const pick = (list, n) => list[Math.floor(some(n) * list.length)];
/** Where the nth of some things goes, spread out but not evenly. @param {number} i @param {number} n @param {number} k */
const spot = (i, n, k) => ((i + 0.15 + some(i + k) * 0.7) * W) / n;
/** How high a hill is, so that it carries on where it started. @param {number} x @param {number} top @param {number[]} waves each wave's height, the nth going n times across @param {number} [from] */
const hill = (x, top, waves, from = 0) => waves.reduce((y, high, i) => y - high * (0.6 + some(900 + i + from * 7) * 0.7) * Math.sin(((i + 1) * x * 2 * Math.PI) / W + from * (i + 1) + some(910 + i + from * 7) * 6.3), top);
/** @param {string} colour @param {number} top @param {number[]} waves @param {number} [from] */
const hills = (colour, top, waves, from) => `<path fill="${colour}" d="M0 ${H}${Array.from({ length: 61 }, (_, i) => `L${i * 20} ${hill(i * 20, top, waves, from).toFixed(1)}`).join('')}V${H}z"/>`;
/** @param {string} colour @param {number} x @param {number} y @param {number} w @param {number} high */
const box = (colour, x, y, w, high) => `<path fill="${colour}" d="M${x} ${y}h${w}v${high}h${-w}z"/>`;
/** @param {string} colour @param {number} x @param {number} y its foot @param {number} size */
const pine = (colour, x, y, size) => `<path fill="${colour}" d="M${x} ${y - size}l${size * 0.2} ${size * 0.36}h${-size * 0.09}l${size * 0.2} ${size * 0.34}h${-size * 0.1}l${size * 0.16} ${size * 0.34}h${-size * 0.74}l${size * 0.16} ${-size * 0.34}h${-size * 0.1}l${size * 0.2} ${-size * 0.34}h${-size * 0.09}z"/>`;
/** @param {string} colour @param {string} trunk @param {number} x @param {number} y @param {number} size */
const tree = (colour, trunk, x, y, size) => `${box(trunk, x - 2, y - size * 0.5, 4, size * 0.5)}<circle fill="${colour}" cx="${x}" cy="${y - size * 0.68}" r="${size * 0.34}"/>`;
/** @param {string} colour @param {number} x @param {number} y @param {number} rx @param {number} [ry] */
const blob = (colour, x, y, rx, ry = rx) => `<ellipse fill="${colour}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}"/>`;
/** @param {string} colour @param {string} d */
const path = (colour, d) => `<path fill="${colour}" d="${d}"/>`;
/** @param {string} colour @param {number} width @param {string} d */
const line = (colour, width, d) => `<path fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`;
/** Draws something at a place, its foot at 0, 0. @param {number} x @param {number} y @param {number} size @param {string} inside @param {boolean} [flip] */
const put = (x, y, size, inside, flip) => `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(flip ? -size : size).toFixed(2)} ${size.toFixed(2)})">${inside}</g>`;
/** @template T @param {number} n @param {(i: number) => T} make */
const each = (n, make) => Array.from({ length: n }, (_, i) => make(i)).join('');

/** @type {Record<string, (light: Light) => string>} */
const DRAWN = {
  houses: ({ c, lit }) => hills(c('#4d7d5b'), 150, [8, 5]) + each(15, (i) => {
    const x = i * 80 + 6, w = 44 + some(i) * 22, high = 34 + some(i + 20) * 34, y = 178 - high;
    const wall = c(['#c98d6b', '#d9c7a3', '#b8655a', '#9fb0bd', '#cfa98a'][Math.floor(some(i + 40) * 5)]);
    const glass = lit && some(i + 60) > 0.25 ? '#ffd983' : c('#cfe6f2');
    return tree(c('#3f7d4c'), c('#5b4636'), x + w + 9, 182, 34 + some(i + 80) * 20) + box(wall, x, y, w, high)
      + box(c('#7a5148'), x + w * 0.7, y - 20, 7, 18) + `<path fill="${c('#6b4a4f')}" d="M${x - 5} ${y}l${w / 2 + 5} -24l${w / 2 + 5} 24z"/>`
      + box(glass, x + w * 0.16, y + 9, 10, 11) + box(glass, x + w * 0.62, y + 9, 10, 11) + box(c('#4b3a46'), x + w / 2 - 5, 160, 10, 18);
  }) + box(c('#3b6a49'), 0, 177, W, 23),

  mountains: ({ c }) => each(8, (i) => {
    const x = i * 150 + some(i) * 30, high = 110 + some(i + 9) * 70, w = high * 0.95, y = 190 - high;
    return [0, -W].map((by) => `<path fill="${c(i % 2 ? '#6f83a3' : '#7d90ae')}" d="M${x + by - w} 190L${x + by} ${y}L${x + by + w} 190z"/><path fill="${c('#eef4fb')}" d="M${x + by} ${y}l${w * 0.25} ${high * 0.25}l${-w * 0.11} ${-high * 0.05}l${-w * 0.1} ${high * 0.1}l${-w * 0.12} ${-high * 0.09}l${-w * 0.17} ${high * 0.04}z"/>`).join('');
  }) + hills(c('#4a7a5e'), 160, [9, 6, 4]) + each(26, (i) => pine(c('#2f5f49'), i * 46 + some(i) * 24 + 8, hill(i * 46, 172, [9, 6, 4]), 24 + some(i + 5) * 18)) + hills(c('#386650'), 181, [5, 4], 2),

  fields: ({ c, lit }) => hills(c('#8fb268'), 120, [14, 9], 1) + hills(c('#d6bf62'), 140, [12, 8], 3)
    + each(40, (i) => `<path stroke="${c('#b89f4b')}" stroke-width="1.5" fill="none" d="M${i * 30} ${hill(i * 30, 143, [12, 8], 3).toFixed(1)}l-16 60"/>`)
    + hills(c('#6f9f55'), 164, [9, 5], 5) + each(9, (i) => tree(c('#4b7f45'), c('#5b4636'), i * 133 + some(i) * 60 + 10, hill(i * 133, 168, [9, 5], 5), 34 + some(i + 7) * 14))
    + put(120 + some(70) * 940, 174, 1, box(c('#a8473f'), -23, -36, 46, 36) + path(c('#6c3434'), 'M-30 -35l30 -24l30 24z') + box(lit ? '#ffd983' : c('#f0e3d0'), -8, -22, 16, 22))
    + each(9, (i) => { const x = 60 + i * 125 + some(i + 3) * 50; return `<ellipse fill="${c('#f5f1e6')}" cx="${x}" cy="186" rx="8" ry="5.5"/><circle fill="${c('#3c3a3f')}" cx="${x + 9}" cy="184" r="3.2"/>`; }),

  forest: ({ c }) => hills(c('#6d9a8b'), 130, [12, 7], 2) + each(34, (i) => pine(c('#4f8272'), i * 35 + some(i) * 12 + 12, 176, 80 + some(i + 4) * 46))
    + each(28, (i) => pine(c('#2f614f'), i * 43 + some(i + 8) * 14 + 14, 194, 70 + some(i + 2) * 52)) + hills(c('#264f40'), 186, [4, 3]),

  sea: ({ c, lit }) => box(c('#3f8fb8'), 0, 110, W, 90) + each(46, (i) => box(c('#8cc7dd'), some(i) * 1150, 116 + some(i + 50) * 44, 18 + some(i + 90) * 26, 1.6))
    + [210, 560, 930].map((x, i) => [x + (some(i + 71) - 0.5) * 260, 0.7 + some(i + 75) * 0.6]).map(([x, s]) => `<g transform="translate(${x} 126) scale(${s})"><path fill="${c('#fdfdfb')}" d="M0 -46v38h26zM-4 -38v30h-18z"/><path fill="${c('#a8473f')}" d="M-24 -4h52l-9 12h-34z"/></g>`).join('')
    + hills(c('#e2cb98'), 172, [7, 4], 1) + `<path fill="${c('#6d6f78')}" d="M690 182l16 -30h58l26 30z"/><path fill="${c('#f7f3ec')}" d="M722 154l5 -78h16l5 78z"/><path fill="${c('#c4483f')}" d="M725 112h20l1 14h-22zM728 76l7 -14l7 14z"/>`
    + box(lit ? '#ffe9a0' : c('#b9d7e2'), 728, 78, 14, 11) + (lit ? '<path fill="#ffe9a0" opacity=".12" d="M735 83L420 48v62zM735 83l315 -35v62z"/>' : '')
    + each(6, (i) => { const x = 330 + i * 44; return box(c(['#d9634f', '#5aa7b8', '#e9b949', '#7fb069', '#8e7cc3', '#e88b6f'][i]), x, 156, 28, 26) + `<path fill="${c('#f4efe6')}" d="M${x - 3} 157l17 -15l17 15z"/>` + box(c('#f4efe6'), x + 9, 164, 10, 18); }),

  city: ({ c, lit }) => each(24, (i) => box(c('#7f93b3'), i * 50, 200 - (70 + some(i + 3) * 96), 50, 190)) + each(17, (i) => {
    const x = i * 70 + 4, w = 46 + some(i) * 14, high = 56 + some(i + 30) * 92, y = 200 - high;
    return box(c(['#4d5f80', '#5a6c8c', '#465674'][i % 3]), x, y, w, high) + (some(i + 12) > 0.6 ? box(c('#465674'), x + w / 2 - 1.5, y - 18, 3, 18) : '')
      + each(Math.floor((w - 8) / 11) * Math.floor(high / 17), (n) => {
        const across = Math.floor((w - 8) / 11), on = some(i * 50 + n) > 0.45;
        return box(lit ? (on ? '#ffdf91' : c('#39475f')) : c('#b7cbe0'), x + 7 + (n % across) * 11, y + 8 + Math.floor(n / across) * 17, 5, 8);
      });
  }),

  desert: ({ c }) => hills(c('#d99a6c'), 132, [12, 10, 5], 1) + each(2 + Math.floor(some(74) * 2), (i) => put(spot(i, 3, 76), 172, 0.7 + some(i + 79) * 0.6, path(c('#b96f4d'), 'M-52 0v-50l14 -14h76l12 14v50z')))
    + hills(c('#e2b277'), 158, [10, 7], 4) + Array.from({ length: 4 + Math.floor(some(72) * 5) }, (_, i) => spot(i, 9, 73)).map((x, i) => { const s = 0.8 + some(i) * 0.5; return `<path transform="translate(${x} 182) scale(${s})" fill="none" stroke="${c('#4f8a5b')}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" d="M0 0V-54M0 -18H-16V-36M0 -26H15V-44"/>`; }).join('')
    + hills(c('#cf9a5f'), 182, [5, 4], 2),

  lake: ({ c, lit }) => each(9, (i) => { const x = spot(i, 9, 10), high = 50 + some(i + 20) * 56; return path(c(i % 2 ? '#7288a8' : '#8197b4'), `M${x - high * 1.3} 150L${x} ${150 - high}L${x + high * 1.3} 150z`) + path(c('#eef4fb'), `M${x} ${150 - high}l${high * 0.26} ${high * 0.2}l${-high * 0.14} ${-high * 0.03}l${-high * 0.12} ${high * 0.1}l${-high * 0.26} ${-high * 0.07}z`); })
    + hills(c('#4d7f62'), 138, [5, 4, 3], 1) + each(30, (i) => { const x = spot(i, 30, 30); return pine(c('#2f614f'), x, hill(x, 146, [5, 4, 3], 1), 18 + some(i + 60) * 16); })
    + box(c('#4d93b8'), 0, 148, W, 52) + each(34, (i) => box(c('#9bcbdd'), spot(i, 34, 100), 152 + some(i + 140) * 40, 14 + some(i + 180) * 40, 1.5))
    + put(150 + some(1) * 900, 152, 1, box(c('#7a5238'), -22, -22, 44, 22) + path(c('#4d3a35'), 'M-29 -21l29 -20l29 20z') + box(lit ? '#ffd983' : c('#cfe6f2'), -14, -15, 9, 9) + box(c('#4b3323'), 4, -16, 9, 16) + box(c('#6d4c36'), 20, -2, 40, 3) + box(c('#6d4c36'), 52, -2, 3, 12))
    + each(2, (i) => put(100 + some(i + 3) * 1000, 172 + i * 12, 0.9, path(c(pick(['#c4483f', '#e2a23b', '#3f8f74'], i + 5)), 'M-30 -6q30 12 60 0q-6 12 -14 12h-32q-8 0 -14 -12z') + blob(c('#3a3f55'), -4, -14, 4.5) + line(c('#3a3f55'), 5, 'M-4 -9v8') + line(c('#8a6a45'), 2, 'M8 -18l-16 22')))
    + each(16, (i) => { const x = spot(i, 16, 220); return line(c('#5d8a4f'), 2.5, `M${x} 200l-4 -22M${x + 5} 200v-28M${x + 10} 200l5 -20`); }),

  village: ({ c, lit }) => hills(c('#c9d8ea'), 128, [13, 8], 1) + each(18, (i) => { const x = spot(i, 18, 10); return pine(c('#4b7a72'), x, hill(x, 132, [13, 8], 1), 24 + some(i + 30) * 18); })
    + hills(c('#e3ecf6'), 158, [7, 5], 3) + each(11, (i) => {
      const x = spot(i, 11, 50), w = 40 + some(i + 60) * 22, high = 24 + some(i + 70) * 20, y = 180 - high;
      return box(c(pick(['#a3574a', '#8b6a52', '#c79a6b', '#6f7f95'], i + 80)), x, y, w, high) + path(c('#f7fafe'), `M${x - 6} ${y + 2}l${w / 2 + 6} -26l${w / 2 + 6} 26q-5 5 -9 0q-6 6 -11 0q-7 6 -13 0z`)
        + box(c('#6f4a42'), x + w * 0.7, y - 22, 7, 14) + box(c('#f7fafe'), x + w * 0.7 - 1, y - 24, 9, 4) + box(lit ? '#ffd983' : c('#cfe6f2'), x + 7, y + 8, 9, 9) + box(lit ? '#ffd983' : c('#cfe6f2'), x + w - 16, y + 8, 9, 9) + box(c('#4b3a46'), x + w / 2 - 4, 166, 8, 14);
    }) + box(c('#f4f8fd'), 0, 178, W, 22)
    + each(3, (i) => put(spot(i, 3, 90), 190, 0.8 + some(i + 95) * 0.4, blob(c('#ffffff'), 0, -9, 11) + blob(c('#ffffff'), 0, -24, 8) + blob(c('#ffffff'), 0, -36, 6) + box(c('#2f3348'), -6, -46, 12, 7) + box(c('#2f3348'), -9, -40, 18, 2) + path(c('#ef8b3a'), 'M0 -36l9 1.5l-9 1.5z') + line(c('#c4483f'), 3, 'M-6 -30q6 3 12 0v7') + line(c('#5b4636'), 1.5, 'M-7 -25l-10 -7M7 -25l10 -6')))
    + each(6, (i) => { const x = spot(i, 6, 99); return box(c('#39415c'), x, 160, 2.5, 32) + (lit ? `<circle fill="#ffd983" opacity=".25" cx="${x + 1}" cy="158" r="13"/>` : '') + blob(lit ? '#ffe9a0' : c('#dfe6ee'), x + 1, 158, 4); }),

  island: ({ c }) => each(4, (i) => blob(c('#4f8f7a'), spot(i, 4, 160), 130, 40 + some(i + 165) * 60, 12 + some(i + 170) * 22)) + box(c('#37a0b8'), 0, 128, W, 72)
    + each(44, (i) => box(c('#93dbe0'), spot(i, 44, 10), 132 + some(i + 60) * 60, 16 + some(i + 110) * 34, 1.5))
    + each(3, (i) => {
      const x = 120 + spot(i, 3, 180) * 0.82, w = 90 + some(i + 185) * 60;
      const palm = (/** @type {number} */ at, /** @type {number} */ high, /** @type {number} */ lean) => line(c('#8a6238'), 6, `M${at} 178q${lean * 0.2} ${-high * 0.6} ${lean} ${-high}`)
        + [-160, -125, -90, -55, -20, 20, 200].map((turn) => { const [dx, dy] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)]; return line(c('#2f8f5a'), 5.5, `M${at + lean} ${178 - high}q${(dx * 16).toFixed(1)} ${(dy * 20 - 6).toFixed(1)} ${(dx * 32).toFixed(1)} ${(dy * 14 + 10).toFixed(1)}`); }).join('') + blob(c('#6b4526'), at + lean + 2, 181 - high, 3.5);
      return blob(c('#ecd59b'), x, 186, w, 17) + blob(c('#5aa45f'), x, 180, w * 0.6, 8) + palm(x - 24, 50 + some(i + 190) * 22, 16) + palm(x + 22, 40 + some(i + 195) * 24, -14)
        + (some(i + 198) > 0.45 ? box(c('#a87845'), x - 10, 160, 26, 20) + path(c('#d9b25f'), `M${x - 20} 163l23 -20l23 20z`) : '');
    }) + put(80 + some(199) * 1040, 160, 1, path(c('#fdfdfb'), 'M0 -44v36h24zM-4 -36v28h-16z') + path(c('#e2733b'), 'M-22 -5h48l-8 11h-32z')),

  farm: ({ c, lit }) => hills(c('#9dbd6d'), 126, [13, 8], 1) + hills(c('#7fa95a'), 148, [9, 6], 4) + each(7, (i) => { const x = spot(i, 7, 10); return tree(c('#4b7f45'), c('#5b4636'), x, hill(x, 150, [9, 6], 4) + 2, 30 + some(i + 20) * 18); })
    + box(c('#6c9a4c'), 0, 174, W, 26) + put(160 + some(30) * 380, 180, 1, box(c('#b03f38'), -40, -44, 80, 44) + path(c('#6c3434'), 'M-46 -42l14 -22h64l14 22z') + box(c('#f2e8da'), -14, -30, 28, 30) + line(c('#b03f38'), 2.5, 'M-13 -29l26 28M13 -29l-26 28') + box(lit ? '#ffd983' : c('#4b2a2a'), -6, -56, 12, 9)
      + box(c('#c3cbd6'), 48, -62, 24, 62) + path(c('#8f9aab'), 'M48 -62q12 -20 24 0z'))
    + put(700 + some(31) * 400, 178, 1, path(c('#8a94a6'), 'M-3 0l2 -74h3l2 74z') + [0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<path transform="rotate(${a + some(32) * 45} 0 -74)" fill="${c('#e8edf3')}" d="M-2 -76l-4 -22h9z"/>`).join('') + blob(c('#c4483f'), 0, -74, 4))
    + each(5, (i) => put(spot(i, 5, 40), 190, 0.8 + some(i + 45) * 0.4, blob(c('#dcb955'), 0, -11, 13, 11) + blob(c('#c19b3d'), 0, -11, 7, 6) + blob(c('#dcb955'), 0, -11, 3.5, 3)))
    + each(6, (i) => put(spot(i, 6, 60), 194, 0.9, path(c('#f4efe8'), 'M-14 -18h24q6 0 6 6v5h-32v-6z') + box(c('#f4efe8'), -13, -8, 3, 8) + box(c('#f4efe8'), 10, -8, 3, 8) + blob(c('#3b3338'), -4, -14, 4.5, 3) + blob(c('#3b3338'), 8, -11, 3.5, 2.5) + blob(c('#3b3338'), 18, -18, 5, 4), some(i + 66) > 0.5))
    + put(560 + some(70) * 160, 196, 1, box(c('#3f8a4c'), -14, -20, 26, 11) + box(c('#3f8a4c'), -16, -34, 16, 16) + box(c('#cfe6f2'), -13, -31, 10, 9) + blob(c('#2b2d38'), -9, -8, 9) + blob(c('#d8b13c'), -9, -8, 4) + blob(c('#2b2d38'), 11, -5, 5.5)),

  castle: ({ c, lit }) => hills(c('#7f9fae'), 128, [14, 9], 2) + hills(c('#5c8a63'), 150, [10, 7], 5) + (() => {
    const x = 260 + some(1) * 680, y = 152, stone = c(pick(['#a7a3ad', '#b8a98f', '#9aa6b8'], 2)), dark = c('#77738a'), roof = c(pick(['#7c4a6a', '#4a6a9c', '#a8473f', '#3f7a6a'], 3)), glass = lit ? '#ffd983' : c('#4b4a60');
    const tower = (/** @type {number} */ at, /** @type {number} */ w, /** @type {number} */ high) => box(stone, at, y - high, w, high) + path(roof, `M${at - 5} ${y - high}l${w / 2 + 5} ${-w * 1.3}l${w / 2 + 5} ${w * 1.3}z`) + box(glass, at + w / 2 - 2.5, y - high + 12, 5, 10)
      + path(c('#e8c04a'), `M${at + w / 2} ${y - high - w * 1.3}v-13l13 4l-13 5z`);
    return path(c('#4f7d57'), `M${x - 190} 190q100 -46 190 -46t190 46z`) + tower(x - 74, 20, 62 + some(4) * 20) + tower(x + 54, 20, 60 + some(5) * 24) + tower(x - 24, 24, 88 + some(6) * 16) + tower(x + 8, 16, 76 + some(7) * 26)
      + box(dark, x - 60, y - 42, 120, 46) + each(10, (i) => box(dark, x - 60 + i * 12.6, y - 49, 7, 8)) + `<path fill="${c('#4b3a30')}" d="M${x - 11} ${y + 4}v-20a11 11 0 0 1 22 0v20z"/>` + box(glass, x - 42, y - 30, 5, 10) + box(glass, x + 36, y - 30, 5, 10);
  })() + hills(c('#477650'), 178, [5, 4], 1) + each(24, (i) => { const x = spot(i, 24, 40); return some(i + 70) > 0.5 ? pine(c('#356148'), x, 192, 28 + some(i + 100) * 22) : tree(c('#4c8352'), c('#5b4636'), x, 192, 26 + some(i + 100) * 18); }),

  harbour: ({ c, lit }) => each(16, (i) => box(c('#8296b2'), i * 75, 130 - some(i + 1) * 44, 75, 90)) + each(3, (i) => put(spot(i, 3, 20), 152, 1, line(c('#d9833b'), 4, 'M-18 0L-10 -84M18 0L10 -84M-58 -84H66M0 -108L-54 -84M0 -108L60 -84M0 -108V-84M-15 -34h30') + line(c('#5a6377'), 1.5, 'M-40 -84v30') + box(c('#b5533f'), -50, -54, 20, 10), some(i + 25) > 0.5))
    + each(20, (i) => { const x = spot(i, 20, 30); return each(1 + Math.floor(some(i + 60) * 3), (n) => box(c(pick(['#c4564a', '#3f80a8', '#d9a53b', '#4c9a72', '#7a6ab0'], i * 4 + n + 90)), x, 138 - n * 13, 34, 12)); })
    + box(c('#6f7482'), 0, 150, W, 14) + box(c('#34688a'), 0, 163, W, 37) + each(34, (i) => box(c('#7fb3cb'), spot(i, 34, 200), 168 + some(i + 240) * 26, 14 + some(i + 280) * 26, 1.5))
    + each(7, (i) => { const hull = c(pick(['#c4483f', '#2f6f9c', '#f0ece2', '#3f8a5f', '#2d3550'], i + 300)); return put(spot(i, 7, 310), 186, 0.8 + some(i + 320) * 0.4, box(c('#f4efe6'), -12, -24, 22, 14) + box(lit ? '#ffd983' : c('#b9d7e2'), -8, -21, 6, 6) + box(lit ? '#ffd983' : c('#b9d7e2'), 1, -21, 6, 6) + line(c('#5b4636'), 2, 'M16 -10V-44M16 -42L34 -12') + path(hull, 'M-32 -10h70l-10 14h-50z'), some(i + 330) > 0.5); }),

  savannah: ({ c }) => hills(c('#d8a765'), 130, [10, 7], 1) + path(c('#a98a94'), `M${200 + some(1) * 500} 150l90 -62h60l100 62z`) + hills(c('#e3bd6c'), 152, [7, 5], 3)
    + each(8, (i) => put(spot(i, 8, 10), 168 + some(i + 20) * 10, 0.7 + some(i + 30) * 0.6, line(c('#6b4c35'), 4.5, 'M0 0q-2 -22 2 -34M1 -24l-18 -18M2 -28l17 -14') + blob(c('#6f8f45'), 0, -48, 36, 8) + blob(c('#7f9f4f'), -10, -54, 22, 6), some(i + 40) > 0.5))
    + each(2 + Math.floor(some(50) * 3), (i) => put(spot(i, 5, 51), 186, 0.75 + some(i + 56) * 0.3, path(c('#dba04a'), 'M-16 -36l24 -5l12 -38l6 1l-7 42l-5 10v26h-4v-22l-18 1l-1 21h-4v-25z') + path(c('#dba04a'), 'M19 -80l14 5l-1 4l-12 1z') + line(c('#8a5a2f'), 1.8, 'M22 -80l-1 -6M25 -79l1 -6M-16 -35l-5 13') + [[-8, -34], [2, -36], [9, -42], [14, -56], [17, -68], [-10, -28], [4, -29]].map(([x, y]) => blob(c('#a8662b'), x, y, 2.6, 2.2)).join(''), some(i + 60) > 0.5))
    + each(2 + Math.floor(some(70) * 3), (i) => put(spot(i, 4, 71), 190, 0.7 + some(i + 75) * 0.5, path(c('#8b8fa0'), 'M-26 0v-22q0 -18 22 -18h14q12 0 16 8q10 2 10 14q0 10 5 16l-4 2q-8 -8 -8 -18l-6 -2v20h-9v-14h-21v14z') + path(c('#7a7e90'), 'M8 -36q14 0 12 14q-10 4 -14 -4z') + line(c('#f4efe0'), 2.5, 'M28 -18q4 6 9 4'), some(i + 80) > 0.5))
    + hills(c('#cf9f50'), 188, [4, 3], 2) + each(40, (i) => { const x = spot(i, 40, 100); return line(c('#b3873e'), 1.6, `M${x} 198l-4 -13M${x + 3} 198l1 -16M${x + 6} 198l5 -12`); }),

  funfair: ({ c, lit }) => {
    const glow = (/** @type {number} */ n) => (lit ? pick(['#ffd34d', '#ff8fa8', '#8fe0ff', '#b6ff9c', '#ffb066'], n) : c(pick(['#e2574c', '#f2b63f', '#4a9fd8', '#5fb87a', '#a06cc8'], n)));
    const x = 170 + some(1) * 300, y = 104, turn = some(2) * 30, far = 760 + some(3) * 200;
    return hills(c('#5d8a63'), 148, [8, 5], 1) + line(c('#8f9ab5'), 5, `M${x - 34} 182L${x} ${y}L${x + 34} 182`) + [62, 54].map((r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${c('#d8dfec')}" stroke-width="${r > 60 ? 3.5 : 1.5}"/>`).join('')
      + each(12, (i) => { const a = ((i * 30 + turn) * Math.PI) / 180, [gx, gy] = [x + Math.cos(a) * 62, y + Math.sin(a) * 62]; return line(c('#c3cde0'), 1.5, `M${x} ${y}L${gx.toFixed(1)} ${gy.toFixed(1)}`) + path(glow(i + 10), `M${(gx - 7).toFixed(1)} ${(gy + 2).toFixed(1)}h14l-2 10h-10z`) + (lit ? blob(glow(i + 10), gx, gy, 2.6) : ''); })
      + line(c('#d94f4f'), 4, `M${far - 170} 178q30 -100 70 -96t50 70q10 22 26 -14t46 -40t50 52q10 26 40 28`) + each(16, (i) => line(c('#9aa5bd'), 1.4, `M${far - 160 + i * 18} 182v-${(20 + Math.abs(Math.sin(i * 0.9)) * 22).toFixed(0)}`))
      + each(7, (i) => { const at = spot(i, 7, 40), w = 26 + some(i + 50) * 22, [a, b] = [c(pick(['#d94f4f', '#3f80b8', '#e0963a', '#5a9a5f', '#9a5ab0'], i + 60)), c('#f7f1e6')]; return box(b, at - w, 166, w * 2, 22) + each(4, (n) => box(a, at - w + n * (w / 2), 166, w / 4, 22)) + path(a, `M${at - w - 5} 167L${at} ${144 - some(i + 70) * 14}L${at + w + 5} 167z`) + path(b, `M${at - w * 0.3} 167L${at} 148L${at + w * 0.3} 167z`) + path(glow(i + 80), `M${at} 146v-14l11 4l-11 5z`); })
      + box(c('#4c7653'), 0, 184, W, 16) + each(48, (i) => blob(glow(i + 100), i * 25 + 12, 170 + Math.sin(((i % 8) / 8) * Math.PI) * 9, 2.4));
  },

  railway: ({ c, lit }) => hills(c('#86a98a'), 122, [12, 8], 1) + hills(c('#699460'), 146, [9, 5], 4) + each(12, (i) => { const x = spot(i, 12, 10); return tree(c('#4b7f45'), c('#5b4636'), x, hill(x, 148, [9, 5], 4) + 2, 24 + some(i + 20) * 14); })
    + box(c('#a5876f'), 0, 124, W, 10) + each(15, (i) => `<path fill="${c('#957862')}" d="M${i * 80} 133h80v60h-10v-26a30 30 0 0 0 -60 0v26h-10z"/>`) + box(c('#7b614f'), 0, 121, W, 4)
    + (() => {
      const x = 260 + some(30) * 420, paint = c(pick(['#2f7a4f', '#b03a3a', '#2c5c9a', '#3a3a48'], 31));
      const cars = 3 + Math.floor(some(32) * 4);
      return put(x, 121, 1, each(6, (i) => `<circle cx="${(14 + i * 18 + some(i + 33) * 8).toFixed(1)}" cy="${(-42 - i * 6 - some(i + 40) * 6).toFixed(1)}" r="${5 + i * 2.1}" fill="${c('#f1f4f8')}" opacity="${0.75 - i * 0.1}"/>`)
        + box(paint, 0, -22, 40, 16) + box(paint, 34, -32, 22, 27) + box(lit ? '#ffd983' : c('#cfe6f2'), 40, -28, 10, 9) + box(c('#2b2d38'), 7, -33, 6, 12) + blob(c('#d8b13c'), 22, -23, 4) + [8, 22, 36, 50].map((at) => blob(c('#2b2d38'), at, -4, 4.5)).join('') + path(c('#2b2d38'), 'M0 -7l-8 7h8z')
        + each(cars, (n) => { const at = 60 + n * 50; return box(c(pick(['#8f3a3a', '#d9c7a3', '#3f6f9c'], 34)), at, -27, 46, 21) + box(c('#4b4650'), at - 1, -30, 48, 4) + [6, 19, 32].map((w) => box(lit ? '#ffd983' : c('#cfe6f2'), at + w, -22, 8, 8)).join('') + blob(c('#2b2d38'), at + 10, -4, 4) + blob(c('#2b2d38'), at + 36, -4, 4); }));
    })() + hills(c('#557f4e'), 188, [5, 3], 2) + each(14, (i) => blob(c('#477243'), spot(i, 14, 60), 194, 18 + some(i + 70) * 16, 10 + some(i + 80) * 8)),

  blossom: ({ c, lit }) => (() => { const x = 250 + some(1) * 700; return path(c('#7f8fb8'), `M${x - 250} 170Q${x - 80} 130 ${x - 34} 52q34 -10 68 0Q${x + 80} 130 ${x + 250} 170z`) + path(c('#f3f6fc'), `M${x - 34} 52q34 -10 68 0q10 24 22 40l-14 -7l-10 14l-14 -14l-16 18l-12 -16l-14 10l-6 -12l-16 8q12 -20 12 -41z`); })()
    + hills(c('#8fb07a'), 152, [9, 6], 2) + (() => {
      const x = 160 + some(2) * 880, floor = (/** @type {number} */ y, /** @type {number} */ w) => box(c('#b5483f'), x - w * 0.55, y - 16, w * 1.1, 16) + [-0.3, 0, 0.3].map((at) => box(lit ? '#ffd983' : c('#f4e6cc'), x + w * at - 3, y - 12, 6, 9)).join('') + path(c('#3f4660'), `M${x - w - 8} ${y - 17}q${w * 0.35} 3 ${w * 0.55} -9h${w * 0.9 + 16}q${w * 0.2} 12 ${w * 0.55} 9l-5 5h${-w * 2 - 6}z`);
      return floor(176, 34) + floor(151, 28) + floor(128, 22) + floor(107, 16) + line(c('#d8b13c'), 2.5, `M${x} 82v-22`);
    })() + put(120 + some(3) * 960, 190, 1, box(c('#c9402f'), -22, -42, 6, 42) + box(c('#c9402f'), 16, -42, 6, 42) + path(c('#c9402f'), 'M-34 -52q34 8 68 0l-3 9h-62z') + box(c('#c9402f'), -26, -36, 52, 5))
    + box(c('#7fa56c'), 0, 180, W, 20) + each(15, (i) => { const x = spot(i, 15, 20), s = 0.8 + some(i + 40) * 0.7, pink = c(pick(['#f7b8cf', '#f9cadb', '#f09fbd'], i + 60)); return put(x, 192, s, line(c('#5f4338'), 5, 'M0 0q-3 -16 1 -26M1 -20l-13 -14M1 -22l13 -13') + blob(pink, -13, -38, 14, 11) + blob(pink, 13, -38, 15, 11) + blob(pink, 0, -48, 16, 12) + blob(c('#fde3ec'), -4, -50, 7, 5)); })
    + each(60, (i) => blob(c('#f7c3d6'), some(i + 100) * W, 186 + some(i + 170) * 13, 1.8, 1.2)),

  tulips: ({ c, lit }) => hills(c('#9dbb83'), 138, [5, 3], 1) + each(3, (i) => put(spot(i, 3, 10), 156 + some(i + 14) * 8, 0.8 + some(i + 18) * 0.5, path(c(pick(['#8a5a42', '#6f7f95', '#5f7a5c'], i + 22)), 'M-15 0l5 -54h20l5 54z') + path(c('#4b3a36'), 'M-12 -53q12 -22 24 0z') + box(lit ? '#ffd983' : c('#e8edf3'), -4, -34, 8, 9) + box(c('#4b3a30'), -5, -15, 10, 15)
      + `<g transform="rotate(${some(i + 26) * 90} 0 -58)">${[0, 90, 180, 270].map((a) => `<g transform="rotate(${a} 0 -58)">${line(c('#f1ece2'), 2, 'M0 -58V-104')}<path fill="${c('#f1ece2')}" opacity=".85" d="M1 -66h10v-36h-10z"/></g>`).join('')}</g>`))
    + [0, 1, 2, 3, 4, 5].map((i) => { const y = 154 + i * 7.5 + i * i * 0.2, colour = c(pick(['#e2483f', '#f2c23b', '#f087b0', '#8d5cc0', '#f4f0ea', '#ef8436'], i + 30)), n = 60 - i * 6; return box(c('#5f9350'), 0, y, W, 11) + each(n, (at) => blob(colour, (at + 0.5 + (some(at + i * 70 + 100) - 0.5) * 0.5) * (W / n), y + 1, 4 + i * 0.9, 3.4 + i * 0.8)); }).join(''),

  camp: ({ c, lit }) => hills(c('#6d8fa0'), 122, [16, 10, 5], 1) + each(34, (i) => pine(c('#42735f'), spot(i, 34, 10), 168, 46 + some(i + 50) * 44)) + box(c('#4f7f52'), 0, 164, W, 36) + each(14, (i) => pine(c('#2c5a47'), spot(i, 14, 90), 182, 62 + some(i + 110) * 50))
    + each(5, (i) => { const paint = pick(['#e0813a', '#3f8fa8', '#c9493f', '#d8b13c', '#6a9a4c'], i + 130); return put(spot(i, 5, 140), 190, 0.8 + some(i + 150) * 0.5, path(lit && some(i + 155) > 0.35 ? '#ffc96b' : c(paint), 'M-34 0L0 -38L34 0z') + path(c('#2b2d38'), 'M-9 0L0 -26L9 0z') + path(c('#f1ece2'), 'M0 -38L34 0h-4L-2 -36z')); })
    + each(2, (i) => put(200 + spot(i, 2, 160) * 0.7, 194, 1, (lit ? '<circle cx="0" cy="-10" r="42" fill="#ff9a3d" opacity=".18"/><circle cx="0" cy="-10" r="24" fill="#ffb84d" opacity=".25"/>' : '') + line(c('#6b4630'), 5, 'M-13 0L13 -6M13 0L-13 -6') + path('#ff8a3a', 'M-9 -5q-3 -12 4 -18q1 -8 7 -13q0 9 5 13q6 9 1 18z') + path('#ffd95a', 'M-4 -5q-1 -8 4 -14q5 6 4 14z'))),

  dinosaurs: ({ c }) => hills(c('#7d9a86'), 134, [10, 8], 1) + (() => { const x = 260 + some(1) * 680; return each(6, (i) => `<circle cx="${(x + (some(i + 2) - 0.3) * 60).toFixed(1)}" cy="${50 - i * 8}" r="${10 + i * 3}" fill="${c('#b7aeb5')}" opacity="${0.7 - i * 0.09}"/>`) + path(c('#7a5a58'), `M${x - 150} 172Q${x - 50} 130 ${x - 26} 62h52Q${x + 50} 130 ${x + 150} 172z`) + path('#ff7a3a', `M${x - 26} 62h52q-4 12 -10 10q-2 26 -8 34q-6 -10 -6 -26q-6 22 -12 22q-6 -14 -4 -28q-8 0 -12 -12z`); })()
    + hills(c('#5f9160'), 156, [8, 6], 4) + each(9, (i) => { const x = spot(i, 9, 10), high = 34 + some(i + 20) * 34; return line(c('#6b5038'), 5, `M${x} 180q3 ${-high / 2} 0 ${-high}`) + [-150, -115, -65, -30, 15, 165].map((a) => { const r = (a * Math.PI) / 180; return line(c('#3f8a52'), 5, `M${x} ${180 - high}q${(Math.cos(r) * 14).toFixed(1)} ${(Math.sin(r) * 18 - 4).toFixed(1)} ${(Math.cos(r) * 28).toFixed(1)} ${(Math.sin(r) * 12 + 8).toFixed(1)}`); }).join(''); })
    + each(2, (i) => put(spot(i, 2, 40), 188, 0.9 + some(i + 44) * 0.5, path(c(pick(['#6a9a6a', '#7a8fb0', '#a88a5a'], i + 48)), 'M-70 -6q22 -4 34 -22q12 -12 30 -10q16 0 22 -18q4 -24 16 -32q12 -4 18 4l-2 6l-14 2q-8 6 -10 24q-2 22 -12 30v22h-9v-16h-22v16h-9v-20q-18 10 -42 14z') + blob(c('#22283a'), 41, -84, 1.6), some(i + 50) > 0.5))
    + each(1 + Math.floor(some(60) * 3), (i) => put(spot(i, 3, 61), 194, 0.8 + some(i + 64) * 0.3, path(c(pick(['#b0603f', '#8a6aa8', '#5f8a4a'], i + 68)), 'M-46 -20q18 -2 26 -14q10 -10 20 -10q4 -12 12 -14h16q8 3 8 8l-16 4l14 3l-2 4h-16q-2 10 -8 14l4 5l-3 2l-6 -5q-2 8 -5 10l2 14h-9l-1 -12l-8 12h-9l6 -20q-14 2 -25 -1z') + blob('#ffffff', 21, -54, 2) + blob('#111111', 21.6, -54, 1), some(i + 70) > 0.5))
    + hills(c('#4a7d4d'), 190, [4, 3], 2) + each(18, (i) => { const x = spot(i, 18, 80); return line(c('#3a6d43'), 3, `M${x} 200q-4 -12 -14 -15M${x} 200q0 -14 2 -22M${x} 200q4 -12 15 -14`); }),

  arctic: ({ c, lit }) => each(9, (i) => { const x = spot(i, 9, 10), high = 40 + some(i + 20) * 60, w = 50 + some(i + 30) * 50; return path(c('#b9d3e8'), `M${x - w} 156l${w * 0.4} ${-high * 0.7}l${w * 0.3} ${high * 0.1}l${w * 0.35} ${-high * 0.4}l${w * 0.6} ${high * 0.5}l${w * 0.3} ${high * 0.5}z`) + path(c('#e6f1fa'), `M${x - w} 156l${w * 0.4} ${-high * 0.7}l${w * 0.3} ${high * 0.1}l${-w * 0.1} ${high * 0.6}z`); })
    + box(c('#3f86ab'), 0, 154, W, 46) + each(16, (i) => blob(c('#e6f1fa'), spot(i, 16, 50), 160 + some(i + 70) * 14, 14 + some(i + 90) * 22, 3)) + hills(c('#eef5fb'), 178, [4, 3], 3)
    + each(2, (i) => put(spot(i, 2, 110), 188, 0.9 + some(i + 114) * 0.4, path(c('#f8fbfe'), 'M-34 0a34 32 0 0 1 68 0z') + line(c('#b6cbdd'), 1.5, 'M-32 -10h64M-26 -20h52M-12 -20v10M12 -20v10M-22 -10v10M0 -10v10M22 -10v10M0 -31v11') + path(lit ? '#ffc96b' : c('#4a5f7c'), 'M22 0v-8a9 9 0 0 1 18 0v8z')))
    + each(5 + Math.floor(some(120) * 8), (i) => put(60 + some(i + 121) * 1080, 192 + some(i + 140) * 6, 0.7 + some(i + 160) * 0.4, blob(c('#2a3148'), 0, -13, 7.5, 13) + blob(c('#f6f8fb'), 1.5, -11, 5, 9.5) + blob(c('#2a3148'), 1, -26, 5.5) + path(c('#ef9a3a'), 'M5 -27l7 1.5l-7 2zM-5 0h5l-2 -3zM1 0h6l-2 -3z') + blob(c('#ffffff'), 3, -27, 1.3), some(i + 180) > 0.5)),

  moonbase: ({ c, lit }) => (lit ? put(140 + some(1) * 920, 60, 1, `<circle r="24" fill="#4a8fd8"/>${path('#6fb56a', 'M-14 -12q8 -8 16 -2q2 8 -6 10q-8 2 -10 -8zM4 2q10 -4 14 4q-2 10 -10 10q-6 -6 -4 -14z')}`) : '') + hills(c('#8c8fa8'), 140, [13, 9, 5], 1)
    + hills(c('#a3a6bb'), 160, [8, 6], 3) + each(12, (i) => { const x = spot(i, 12, 10), w = 12 + some(i + 20) * 26, y = 174 + some(i + 30) * 20; return blob(c('#8b8ea5'), x, y, w, w * 0.28) + blob(c('#777a93'), x, y + 1.5, w * 0.8, w * 0.18); })
    + each(4, (i) => { const x = 100 + spot(i, 4, 40) * 0.84, r = 22 + some(i + 44) * 18; return path(c('#dfe5ef'), `M${x - r} 180a${r} ${r} 0 0 1 ${r * 2} 0z`) + path(lit ? '#8fe8ff' : c('#8fc4dc'), `M${x - r * 0.6} 172a${r * 0.6} ${r * 0.6} 0 0 1 ${r * 1.2} 0z`) + box(c('#c3cad8'), x + r - 2, 170, 34, 9) + line(c('#c3cad8'), 1.8, `M${x} ${180 - r}v-16`) + blob('#ff6b5a', x, 163 - r, 2.4); })
    + put(160 + some(50) * 880, 184, 1 + some(51) * 0.3, path(c('#f4f6fa'), 'M-11 -8q-5 -38 11 -62q16 24 11 62z') + path(c('#d9483f'), 'M-7.5 -50q3 -12 7.5 -20q4.5 8 7.5 20zM-11 -22l-12 22h12zM11 -22l12 22h-12z') + blob(lit ? '#8fe8ff' : c('#5fa8cc'), 0, -38, 5) + path(c('#5a6072'), 'M-7 -8h14l3 8h-20z'))
    + put(120 + some(60) * 960, 196, 1, box(c('#e4e8ef'), -16, -15, 32, 8) + line(c('#e4e8ef'), 2, 'M10 -15v-10h8') + [-11, 0, 11].map((x) => blob(c('#3a3f55'), x, -4, 4.5)).join('')),

  garden: ({ c, lit }) => each(11, (i) => tree(c('#6a9a6a'), c('#5b4636'), spot(i, 11, 10), 158, 44 + some(i + 20) * 30)) + each(60, (i) => box(c(i % 2 ? '#a87c52' : '#b3885d'), i * 20, 134, 19, 40)) + box(c('#946b45'), 0, 141, W, 4) + box(c('#6ba257'), 0, 170, W, 30)
    + put(150 + some(30) * 260, 178, 1, box(c(pick(['#5c8aa0', '#7a9a5c', '#a8664a'], 31)), -30, -44, 60, 44) + path(c('#4b3f4a'), 'M-37 -42l37 -22l37 22z') + box(c('#4b3a30'), -20, -30, 18, 30) + box(lit ? '#ffd983' : c('#cfe6f2'), 8, -32, 14, 13))
    + put(760 + some(32) * 300, 180, 1, `<path fill="${c('#cfe9ec')}" opacity=".8" d="M-44 0v-34l44 -20l44 20v34z"/>` + line(c('#f4f7fa'), 2.5, 'M-44 0v-34l44 -20l44 20v34zM-22 0v-44M0 0v-54M22 0v-44M-44 -20h88') + each(5, (i) => blob(c(i % 2 ? '#d9483f' : '#4b8a4c'), -34 + i * 17, -8, 6)))
    + each(13, (i) => { const x = spot(i, 13, 50), high = 26 + some(i + 60) * 26; return line(c('#4b8a4c'), 2.5, `M${x} 190v${-high}M${x} ${190 - high * 0.4}q8 -2 10 -8`) + each(8, (n) => `<ellipse transform="rotate(${n * 45} ${x} ${190 - high})" cx="${x}" cy="${182 - high}" rx="2.8" ry="6" fill="${c('#f5c02f')}"/>`) + blob(c('#6b4526'), x, 190 - high, 4.5); })
    + each(70, (i) => { const x = some(i + 100) * W, y = 182 + some(i + 180) * 16; return line(c('#4b8a4c'), 1.5, `M${x} ${y + 6}v-6`) + blob(c(pick(['#e2574c', '#f4f0ea', '#a06cc8', '#f087b0', '#4a8fd8'], i + 260)), x, y, 2.8); }),
};

/** The sceneries to choose from. @type {[string, string][]} */
export const SCENERIES = [['houses', 'Houses'], ['mountains', 'Mountains'], ['fields', 'Fields'], ['forest', 'Forest'], ['sea', 'Seaside'], ['city', 'City'], ['desert', 'Desert'],
  ['lake', 'Lake'], ['village', 'Snowy village'], ['island', 'Desert island'], ['farm', 'Farm'], ['castle', 'Castle'], ['harbour', 'Harbour'], ['savannah', 'Safari'], ['funfair', 'Funfair'], ['railway', 'Steam train'],
  ['blossom', 'Cherry blossom'], ['tulips', 'Windmills and tulips'], ['camp', 'Campsite'], ['dinosaurs', 'Dinosaurs'], ['arctic', 'Arctic'], ['moonbase', 'Moon base'], ['garden', 'Garden']];
/** Choosing one, or letting them change. @type {import('./tile-look.js').Choice} */
export const SCENERY_CHOICE = ['scene', 'Scenery', [['', 'A new one each hour'], ['often', 'A new one every 5 minutes'], ['day', 'A new one each day'], ...SCENERIES, ['none', 'None']]];
/** @type {import('./tile-look.js').Choice} */
export const SEASON_CHOICE = ['season', 'Seasons', [['', 'Like outside'], ['spring', 'Always spring'], ['summer', 'Always summer'], ['autumn', 'Always autumn'], ['winter', 'Always frosty']]];

/** How long each scenery stays. One that's been chosen is still laid out afresh each hour. @param {string | undefined} chosen */
export const sceneTurn = (chosen) => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / (chosen === 'often' ? 300000 : chosen === 'day' ? 86400000 : 3600000));
/** Which scenery it is now: every one has a turn, in a new order each time round. By the time, so that every tile shows the same one. @param {string | undefined} chosen */
export function sceneNow(chosen) {
  if (chosen && Object.hasOwn(DRAWN, chosen)) return chosen;
  const turn = sceneTurn(chosen);
  const roll = dice(Math.floor(turn / SCENERIES.length));
  return SCENERIES.map(([id]) => ({ id, at: roll() })).sort((a, b) => a.at - b.at)[turn % SCENERIES.length].id;
}

/** What each season does to the greens: how much, and towards what. @type {Record<string, [number, number[]]>} */
const SEASONS = { summer: [0, [0, 0, 0]], spring: [0.14, [150, 214, 96]], autumn: [0.5, [196, 112, 44]], winter: [0.24, [222, 232, 242]] };
/** A scenery as a picture that repeats across, or '' for none. @param {string | undefined} chosen @param {number} light 0 (night) to 1 @param {string} [season] */
export function scenery(chosen, light, season) {
  if (chosen === 'none') return '';
  const name = sceneNow(chosen);
  const turn = sceneTurn(chosen);
  const step = Math.round(light * 8) / 8;
  const month = new Date().getMonth();
  const [much, towards] = SEASONS[season || (month < 2 || month === 11 ? 'winter' : month < 5 ? 'spring' : month < 8 ? 'summer' : 'autumn')];
  return once(`${name} ${turn} ${step} ${season || ''}`, () => {
    seed = turn % 99991;
    const bright = 0.28 + step * 0.56;
    const c = (/** @type {string} */ colour) => {
      const was = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
      const green = was[1] > was[0] && was[1] > was[2] + 12 ? much : 0;
      return `#${was.map((v, i) => Math.round((v + (towards[i] - v) * green) * bright + [8, 14, 40][i] * (1 - bright)).toString(16).padStart(2, '0')).join('')}`;
    };
    const inside = DRAWN[name]({ c, lit: step < 0.45 });
    // Half of them the other way round.
    return picture(W, H, some(998) > 0.5 ? `<g transform="translate(${W} 0) scale(-1 1)">${inside}</g>` : inside);
  });
}
