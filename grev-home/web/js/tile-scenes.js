// @ts-check
// The moving picture that fills each tile, as the sky does the clock and weather ones: a background, the ground, something
// in the middle of doing what the tile is for, and things going past. What's in each is in scene-pictures.js.
// They only move while the sky does (sky.js stir), and only by transform and opacity, so the tablet can rest.
import { h } from './ui.js';
import { dice, picture } from './sky-pictures.js';
import { appScene, SCENES } from './scene-pictures.js';

/**
 * @typedef {[svg: string, motion?: string, seconds?: number, origin?: string]} Layer one drawing, 100 by 100, and how it moves
 * @typedef {{ x: number, y: number, size: number, layers: Layer[], hero?: boolean, delay?: number }} Thing x and y: its middle and its foot, in hundredths of the tile
 * @typedef {{ n: number, art: string[], motion: string, size: [number, number], seconds: [number, number], x?: [number, number], y?: [number, number] }} Scatter
 * @typedef {{ skies: [string, string][], floor?: string, line?: [string, number, number], back?: string, things: (Thing | Scatter)[] }} Scene
 *   skies: colours from the top down, a different one each day; floor: 100 by 100, stretched along the bottom;
 *   line: stretched right across, how far up it is and how high; back: 100 by 100, over and over behind it all
 */

/** What can be chosen about it. @type {import('./tile-look.js').Choice[]} */
export const SCENE_CHOICES = [
  ['moving', 'Moving picture', [['', 'Fills the tile'], ['off', 'Off, just the icon']]],
  ['tint', 'Its colours', [['', 'Different each day'], ['1', 'First'], ['2', 'Second'], ['3', 'Third']]],
];

/** Every drawing, made once. @type {Map<string, string>} */
const drawn = new Map();
/** @param {string} svg @param {string} [more] */
function image(svg, more = '') {
  const key = more + svg;
  let url = drawn.get(key);
  if (!url) {
    url = more ? `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" ${more}>${svg}</svg>`)}")` : picture(100, 100, svg);
    drawn.set(key, url);
  }
  return url;
}
/** @param {string} text */
const numbered = (text) => [...text].reduce((n, c) => (Math.imul(n, 31) + (c.codePointAt(0) || 0)) | 0, 7);

/** @param {string} id a tile's, or app:… @param {string} [colour] an app's */
export const hasScene = (id, colour) => Object.hasOwn(SCENES, id) || (id.startsWith('app:') && !!colour);

/** @param {Scene} scene @param {string} id @param {number} turn which of its colours, and how things are laid out */
function draw(scene, id, turn) {
  const roll = dice(numbered(id) + turn * 7919);
  const between = (/** @type {[number, number]} */ [from, to]) => from + roll() * (to - from);
  const [top, bottom] = scene.skies[turn % scene.skies.length];
  /** @param {string} svg @param {string} motion @param {Partial<CSSStyleDeclaration>} style */
  const part = (svg, motion, style) => h('i', { class: motion ? `m-${motion}` : '', style: { backgroundImage: image(svg), ...style } });
  /** @param {string} kind @param {number} x @param {number} y @param {number} size @param {Node[]} parts */
  const thing = (kind, x, y, size, parts) => {
    const [side, half] = [`calc(${size.toFixed(1)} * var(--u))`, `calc(${(size / -2).toFixed(1)} * var(--u))`];
    return h('div', { class: kind, style: { left: `${x.toFixed(1)}%`, bottom: `${y.toFixed(1)}%`, width: side, height: side, marginLeft: half } }, ...parts);
  };
  const things = scene.things.flatMap((t) => {
    if ('art' in t) {
      return Array.from({ length: t.n }, (_, i) => {
        const seconds = between(t.seconds);
        const from = t.x || [2, 98];
        const x = from[0] + ((i + roll()) / t.n) * (from[1] - from[0]); // spread out, but not evenly
        return thing('thing', x, between(t.y || [0, 90]), between(t.size), [
          part(t.art[(i + turn) % t.art.length], t.motion, { animationDuration: `${seconds.toFixed(2)}s`, animationDelay: `${(-roll() * seconds).toFixed(2)}s` })]);
      });
    }
    return thing(t.hero ? 'thing hero' : 'thing', t.x, t.y, t.size,
      t.layers.map(([svg, motion = '', seconds = 3, origin]) => part(svg, motion, { animationDuration: `${seconds}s`, animationDelay: `${t.delay || 0}s`, ...(origin ? { transformOrigin: origin } : {}) })));
  });
  return h('div', { class: 'scene', style: { background: `linear-gradient(${top}, ${bottom})` } },
    scene.back ? h('b', { class: 'scene-back', style: { backgroundImage: image(scene.back) } }) : '',
    scene.floor ? h('b', { class: 'scene-floor', style: { backgroundImage: image(scene.floor, 'preserveAspectRatio="none"') } }) : '',
    scene.line ? h('b', { class: 'scene-line', style: { bottom: `${scene.line[1]}%`, height: `${scene.line[2]}%`, backgroundImage: image(scene.line[0].replaceAll('<path', '<path vector-effect="non-scaling-stroke"'), 'preserveAspectRatio="none"') } }) : '',
    ...things);
}

/** Puts a tile's picture behind what's on it, or takes it away.
 * @param {HTMLElement} el @param {string} id @param {Record<string, string>} [look] @param {{ colour: string, category: string }} [app] */
export function setScene(el, id, look = {}, app) {
  const on = look.moving !== 'off' && !(id === 'weather' && look.sky) && hasScene(id, app && app.colour);
  const old = el.querySelector(':scope > .scene');
  el.classList.toggle('with-scene', on);
  // Someone's own choice of icon is still shown.
  el.classList.toggle('own-symbol', !!(look.symbol || look.emoji || look.isize || look.wash || look.beside));
  if (!on) { if (old) old.remove(); return; }
  const turn = Number(look.tint || 0) ? Number(look.tint) - 1 : Math.floor(Date.now() / 86400000 - new Date().getTimezoneOffset() / 1440) + Math.abs(numbered(id) % 3);
  const key = `${id} ${turn}`;
  if (old instanceof HTMLElement && old.dataset.shown === key) return; // it carries on from where it is
  const scene = draw(app ? appScene(id.slice(4), app.colour, app.category) : SCENES[id], id, turn);
  scene.dataset.shown = key;
  if (old) old.replaceWith(scene); else el.prepend(scene);
}

/** Whether a tile's picture can be seen just now. @param {HTMLElement} el */
export function sceneOn(el) {
  const scene = el.querySelector(':scope > .scene');
  return scene instanceof HTMLElement && getComputedStyle(scene).display !== 'none' ? scene : null;
}
