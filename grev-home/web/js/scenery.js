// @ts-check
// The sceneries along the bottom of the sky (sky.js): drawn here, darker as the day ends, with the lights on at night.

const W = 1200;
const H = 200;
/** @typedef {{ c: (colour: string) => string, lit: boolean }} Light c: a colour as it is in this light; lit: the lights are on */

/** Always the same "random" number for the same place, 0 to 1. @param {number} n */
const some = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
/** How high a hill is, so that it carries on where it started. @param {number} x @param {number} top @param {number[]} waves each wave's height, the nth going n times across @param {number} [from] */
const hill = (x, top, waves, from = 0) => waves.reduce((y, high, i) => y - high * Math.sin(((i + 1) * x * 2 * Math.PI) / W + from * (i + 1)), top);
/** @param {string} colour @param {number} top @param {number[]} waves @param {number} [from] */
const hills = (colour, top, waves, from) => `<path fill="${colour}" d="M0 ${H}${Array.from({ length: 61 }, (_, i) => `L${i * 20} ${hill(i * 20, top, waves, from).toFixed(1)}`).join('')}V${H}z"/>`;
/** @param {string} colour @param {number} x @param {number} y @param {number} w @param {number} high */
const box = (colour, x, y, w, high) => `<path fill="${colour}" d="M${x} ${y}h${w}v${high}h${-w}z"/>`;
/** @param {string} colour @param {number} x @param {number} y its foot @param {number} size */
const pine = (colour, x, y, size) => `<path fill="${colour}" d="M${x} ${y - size}l${size * 0.2} ${size * 0.36}h${-size * 0.09}l${size * 0.2} ${size * 0.34}h${-size * 0.1}l${size * 0.16} ${size * 0.34}h${-size * 0.74}l${size * 0.16} ${-size * 0.34}h${-size * 0.1}l${size * 0.2} ${-size * 0.34}h${-size * 0.09}z"/>`;
/** @param {string} colour @param {string} trunk @param {number} x @param {number} y @param {number} size */
const tree = (colour, trunk, x, y, size) => `${box(trunk, x - 2, y - size * 0.5, 4, size * 0.5)}<circle fill="${colour}" cx="${x}" cy="${y - size * 0.68}" r="${size * 0.34}"/>`;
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
    + box(c('#a8473f'), 640, 138, 46, 36) + `<path fill="${c('#6c3434')}" d="M633 139l30 -24l30 24z"/>` + box(lit ? '#ffd983' : c('#f0e3d0'), 655, 152, 16, 22)
    + each(9, (i) => { const x = 60 + i * 125 + some(i + 3) * 50; return `<ellipse fill="${c('#f5f1e6')}" cx="${x}" cy="186" rx="8" ry="5.5"/><circle fill="${c('#3c3a3f')}" cx="${x + 9}" cy="184" r="3.2"/>`; }),

  forest: ({ c }) => hills(c('#6d9a8b'), 130, [12, 7], 2) + each(34, (i) => pine(c('#4f8272'), i * 35 + some(i) * 12 + 12, 176, 80 + some(i + 4) * 46))
    + each(28, (i) => pine(c('#2f614f'), i * 43 + some(i + 8) * 14 + 14, 194, 70 + some(i + 2) * 52)) + hills(c('#264f40'), 186, [4, 3]),

  sea: ({ c, lit }) => box(c('#3f8fb8'), 0, 110, W, 90) + each(46, (i) => box(c('#8cc7dd'), some(i) * 1150, 116 + some(i + 50) * 44, 18 + some(i + 90) * 26, 1.6))
    + [[210, 1], [560, 0.7], [930, 1.15]].map(([x, s]) => `<g transform="translate(${x} 126) scale(${s})"><path fill="${c('#fdfdfb')}" d="M0 -46v38h26zM-4 -38v30h-18z"/><path fill="${c('#a8473f')}" d="M-24 -4h52l-9 12h-34z"/></g>`).join('')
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

  desert: ({ c }) => hills(c('#d99a6c'), 132, [12, 10, 5], 1) + `<path fill="${c('#b96f4d')}" d="M250 170v-50l14 -14h76l12 14v50zM840 170v-34l10 -12h40l14 12v34z"/>`
    + hills(c('#e2b277'), 158, [10, 7], 4) + [90, 455, 640, 1010].map((x, i) => { const s = 0.8 + some(i) * 0.5; return `<path transform="translate(${x} 182) scale(${s})" fill="none" stroke="${c('#4f8a5b')}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" d="M0 0V-54M0 -18H-16V-36M0 -26H15V-44"/>`; }).join('')
    + hills(c('#cf9a5f'), 182, [5, 4], 2),
};

/** The sceneries to choose from. @type {[string, string][]} */
export const SCENERIES = [['houses', 'Houses'], ['mountains', 'Mountains'], ['fields', 'Fields'], ['forest', 'Forest'], ['sea', 'Seaside'], ['city', 'City'], ['desert', 'Desert']];
/** Choosing one, or letting them change. @type {import('./tile-look.js').Choice} */
export const SCENERY_CHOICE = ['scene', 'Scenery', [['', 'A new one each hour'], ['often', 'A new one every 5 minutes'], ...SCENERIES, ['none', 'None']]];

/** @type {Map<string, string>} */
const drawn = new Map();
/** A scenery as a picture that repeats across, or '' for none. @param {string | undefined} chosen @param {number} light 0 (night) to 1 */
export function scenery(chosen, light) {
  if (chosen === 'none') return '';
  // By the time, so that every tile shows the same one.
  const name = chosen && DRAWN[chosen] ? chosen : SCENERIES[Math.floor(Date.now() / (chosen === 'often' ? 300000 : 3600000)) % SCENERIES.length][0];
  const step = Math.round(light * 8) / 8;
  const key = name + step;
  let picture = drawn.get(key);
  if (!picture) {
    const bright = 0.28 + step * 0.56;
    const c = (/** @type {string} */ colour) => `#${[1, 3, 5].map((at, i) => Math.round(parseInt(colour.slice(at, at + 2), 16) * bright + [8, 14, 40][i] * (1 - bright)).toString(16).padStart(2, '0')).join('')}`;
    picture = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${DRAWN[name]({ c, lit: step < 0.45 })}</svg>`)}")`;
    drawn.set(key, picture);
  }
  return picture;
}
