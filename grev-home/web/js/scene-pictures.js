// @ts-check
// What's in each tile's moving picture (tile-scenes.js). Every drawing is 100 by 100; the parts of one thing share a square.
// Nothing here says what's on the calendar, in the cupboard or due: it's only a picture, so it mustn't look like news.

/** @typedef {import('./tile-scenes.js').Scene} Scene */
/** @typedef {import('./tile-scenes.js').Layer} Layer */
/** @typedef {import('./tile-scenes.js').Thing} Thing */
/** @typedef {import('./tile-scenes.js').Scatter} Scatter */

// ---- drawing ----
/** @param {number} x @param {number} y @param {number} r @param {string} fill */
const C = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
/** @param {number} x @param {number} y @param {number} rx @param {number} ry @param {string} fill */
const E = (x, y, rx, ry, fill) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}"/>`;
/** @param {number} x @param {number} y @param {number} w @param {number} high @param {string} fill @param {number} [r] */
const R = (x, y, w, high, fill, r = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${high}" rx="${r}" fill="${fill}"/>`;
/** @param {string} d @param {string} fill */
const P = (d, fill) => `<path d="${d}" fill="${fill}"/>`;
/** @param {string} d @param {string} colour @param {number} [w] */
const L = (d, colour, w = 4) => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
/** @param {string} change @param {string} inside */
const G = (change, inside) => `<g transform="${change}">${inside}</g>`;
/** @param {number} n @param {(i: number) => string} make */
const each = (n, make) => Array.from({ length: n }, (_, i) => make(i)).join('');

// ---- putting it together ----
/** The main thing, a little right of the middle and clear of the words. @param {number} size @param {Layer[]} layers @returns {Thing} */
const hero = (size, ...layers) => ({ x: 70, y: 36, size, layers, hero: true });
/** @param {number} x @param {number} y @param {number} size @param {Layer[]} layers @returns {Thing} */
const put = (x, y, size, ...layers) => ({ x, y, size, layers });
/** Lots of something. @param {number} n @param {string | string[]} art @param {string} motion @param {[number, number]} size @param {[number, number]} seconds @param {[number, number]} [x] @param {[number, number]} [y] @returns {Scatter} */
const many = (n, art, motion, size, seconds, x, y) => ({ n, art: [art].flat(), motion, size, seconds, x, y });

// ---- grounds ----
const hills = (/** @type {string} */ a, /** @type {string} */ b) => P('M0 100V30Q20 0 45 24T100 14V100Z', a) + P('M0 100V52Q30 28 60 48T100 40V100Z', b);
const flat = (/** @type {string} */ a, /** @type {string} */ b) => R(0, 12, 100, 88, a) + R(0, 12, 100, 6, b);
const road = R(0, 6, 100, 94, '#3f6b52') + R(0, 22, 100, 78, '#3b4256') + each(6, (i) => R(3 + i * 17, 46, 9, 5, '#f3e7b0'));
const boards = (/** @type {string} */ a, /** @type {string} */ b) => R(0, 10, 100, 90, a) + each(5, (i) => R(0, 10 + i * 18, 100, 1.6, b)) + each(6, (i) => R(8 + i * 17, 10 + (i % 5) * 18, 0.5, 18, b));

// ---- small things that go past ----
const cloud = `<g opacity=".85">${E(50, 62, 42, 16, '#fff') + C(36, 50, 18, '#fff') + C(58, 44, 22, '#fff')}</g>`;
const star = P('M50 8L61 38L93 39L67 58L77 90L50 71L23 90L33 58L7 39L39 38Z', '#ffd65c');
const spark = P('M50 4Q54 46 96 50Q54 54 50 96Q46 54 4 50Q46 46 50 4', '#fff4c2');
const dot = C(50, 50, 22, '#fff') + `<circle cx="50" cy="50" r="42" fill="#fff" opacity=".18"/>`;
const heart = (/** @type {string} */ c) => P('M50 88Q4 54 12 28Q28 4 50 30Q72 4 88 28Q96 54 50 88', c);
const bubble = `<circle cx="50" cy="50" r="40" fill="#d8f6ff" fill-opacity=".22" stroke="#e9fbff" stroke-width="4"/>${L('M28 44Q32 28 46 26', '#fff', 5)}`;
const puff = `<g opacity=".5">${C(50, 56, 26, '#fff') + C(34, 46, 16, '#fff') + C(64, 40, 18, '#fff')}</g>`;
const leaf = P('M10 90Q4 20 90 10Q96 86 24 82Z', '#e8a13d') + L('M12 90Q40 50 72 28', '#9c5f1d', 4);
const drop = P('M50 8Q86 56 78 72Q66 94 50 94Q34 94 22 72Q14 56 50 8', '#7fd0ff');
const note = E(30, 78, 18, 13, '#fff') + E(76, 68, 18, 13, '#fff') + L('M46 76V22L92 12V66', '#fff', 7) + L('M46 34L92 24', '#fff', 7);
const coin = C(50, 50, 42, '#d99a20') + C(50, 50, 35, '#ffd257') + L('M62 36Q50 24 42 38V60Q42 68 36 70H64M34 52H54', '#a86c0c', 6);
const plane = P('M6 48L94 10L68 86L46 62Z', '#f4f9ff') + P('M94 10L46 62L44 88L58 73Z', '#a9c6e8');
const bird = L('M8 50Q28 26 48 52Q68 26 92 48', '#26344f', 7);
const confetti = ['#ff7f9c', '#ffd65c', '#6fd3ff', '#8be28e', '#c9a7ff'].map((c) => G('rotate(24 50 50)', R(30, 38, 40, 24, c, 5)));
const zed = L('M26 24H74L26 76H74', '#dfe8ff', 11);
const paper = R(20, 8, 60, 84, '#fbfaf4', 5) + each(5, (i) => L(`M32 ${26 + i * 13}H${i % 2 ? 58 : 68}`, '#9fb2cc', 4));
const balloon = (/** @type {string} */ c) => P('M50 4C78 4 80 40 54 62H46C20 40 22 4 50 4', c) + L('M50 62Q42 78 52 98', '#ffffff99', 3) + L('M36 20Q32 28 34 36', '#ffffff99', 5);
const balloons = [balloon('#ff6f8f'), balloon('#ffcf4d'), balloon('#5cc8ff'), balloon('#9b8cff')];
const ring = `<circle cx="50" cy="50" r="46" fill="none" stroke="#fff" stroke-width="3" opacity=".75"/>`;
const box = P('M10 30L50 14L90 30V76L50 94L10 76Z', '#dca066') + P('M50 46L90 30V76L50 94Z', '#b77a43') + P('M10 30L50 46L50 94L10 76Z', '#cb8d54') + L('M30 22L70 38V54', '#f7e3c0', 6);
const speech = (/** @type {string} */ c) => P('M12 14H88Q94 14 94 22V62Q94 70 86 70H46L26 90V70H14Q6 70 6 62V22Q6 14 12 14', c) + L('M24 34H76M24 50H60', '#ffffffcc', 6);
const tomato = C(50, 56, 34, '#f0513f') + P('M50 24Q34 14 28 28Q42 26 50 36Q58 26 72 28Q66 14 50 24', '#4fa84f');
const carrot = P('M66 30Q74 44 14 92Q16 40 50 24Z', '#ff9440') + L('M58 26L70 6M64 30L88 14M66 36L92 32', '#5fc06a', 7);
const apple = P('M50 32Q78 14 86 44Q84 88 60 92Q50 86 40 92Q16 88 14 44Q22 14 50 32', '#ea4d4d') + L('M50 32Q50 18 58 10', '#7a4a25', 5) + E(66, 18, 11, 6, '#6dc06a');
const egg = P('M50 10Q84 50 78 70Q68 92 50 92Q32 92 22 70Q16 50 50 10', '#fdf1dd');
const flower = (/** @type {string} */ c) => each(6, (i) => G(`rotate(${i * 60} 50 50)`, E(50, 26, 13, 20, c))) + C(50, 50, 13, '#ffd95e');
const popcorn = C(38, 46, 20, '#fff6d6') + C(62, 42, 22, '#fffbe8') + C(52, 64, 20, '#ffe9ad') + C(56, 50, 6, '#e8b24a');
const tick = C(50, 50, 40, '#4cc98a') + L('M30 52L45 67L72 36', '#fff', 10);
const butterfly = G('rotate(-20 50 50)', E(32, 38, 20, 24, '#ff9d4d') + E(68, 38, 20, 24, '#ff9d4d') + E(36, 68, 14, 17, '#ffd06a') + E(64, 68, 14, 17, '#ffd06a') + R(47, 26, 6, 50, '#4a3450', 3));
const banknote = R(6, 26, 88, 48, '#7dcf98', 6) + R(12, 32, 76, 36, '#a6e5b8', 4) + C(50, 50, 13, '#4e9f70');
const card = (/** @type {string} */ c) => R(8, 22, 84, 56, '#f8fbff', 8) + C(30, 44, 11, c) + P('M14 72Q30 48 46 72Z', c) + L('M56 42H82M56 56H74', '#9fb2cc', 5);
const pill = (/** @type {string} */ c) => G('rotate(-35 50 50)', P('M50 32H28A18 18 0 0 0 28 68H50Z', c) + P('M50 32H72A18 18 0 0 1 72 68H50Z', '#fff'));
const gear = (/** @type {string} */ c) => each(8, (i) => G(`rotate(${i * 45} 50 50)`, R(42, 4, 16, 24, c, 3))) + `<circle cx="50" cy="50" r="26" fill="none" stroke="${c}" stroke-width="20"/>`;
const rays = (/** @type {string} */ c) => each(12, (i) => G(`rotate(${i * 30} 50 50)`, P('M50 50L43 -10H57Z', c)));
const flame = P('M50 6Q84 46 74 72Q66 94 50 94Q34 94 26 72Q20 50 38 40Q50 28 50 6', '#ff8a3c') + P('M50 46Q66 64 60 78Q56 88 50 88Q42 88 40 76Q38 64 50 46', '#ffe07a');
const fire = (/** @type {string} */ c) => each(12, (i) => G(`rotate(${i * 30} 50 50)`, L('M50 34V12', c, 5) + C(50, 5, 4, '#fff')));
const works = ['#ff8fb0', '#ffd86b', '#8fe0ff'].map(fire);
const bulb = P('M50 8A32 32 0 0 1 66 68V78H34V68A32 32 0 0 1 50 8', '#ffe27a') + R(36, 80, 28, 6, '#aab8ca', 3) + R(40, 89, 20, 6, '#8f9db2', 3) + L('M42 50L50 42L58 50V74', '#e09b2d', 4);
const night = many(12, dot, 'glow', [2, 5], [2, 5], [2, 98], [45, 96]);
const clouds = many(3, cloud, 'cross', [22, 44], [26, 46], [0, 0], [62, 84]);
const face = (/** @type {string} */ c, /** @type {string} */ mouth) => C(50, 50, 44, c) + E(35, 42, 5, 7, '#4a3415') + E(65, 42, 5, 7, '#4a3415') + L(mouth, '#4a3415', 6);
const house = (/** @type {string} */ wall, /** @type {string} */ roof) => R(18, 46, 64, 54, wall) + P('M8 50L50 12L92 50Z', roof) + R(66, 16, 10, 20, roof) + R(43, 70, 16, 30, '#7a4b3a', 3);
const lit = R(25, 58, 13, 14, '#ffe38c', 2) + R(64, 58, 13, 14, '#ffe38c', 2);
/** A clock's or stopwatch's hand. @param {number} up @param {string} c */
const hand = (up, c) => L(`M50 56V${up}`, c, 5) + C(50, 56, 5, c);

/** @type {Record<string, Scene>} */
export const SCENES = {
  // ---- plans ----
  today: { skies: [['#ff9e6b', '#ffd59a'], ['#5bb7f0', '#ffe2a8'], ['#f07f9b', '#ffc98f']], floor: hills('#7dbb6a', '#4f9a5b'), things: [
    { x: 70, y: 28, size: 78, layers: [[rays('#fff3b080'), 'spin', 60], [C(50, 50, 27, '#ffd447') + C(50, 50, 22, '#ffe27a')], [E(42, 47, 2.6, 4, '#8a5a10') + E(58, 47, 2.6, 4, '#8a5a10') + L('M41 57Q50 65 59 57', '#8a5a10', 3), 'bob', 4]], hero: true }, clouds,
    many(3, bird, 'visit', [7, 11], [18, 30], [0, 0], [64, 86]), put(16, 30, 30, [house('#fff0dc', '#c9584c')]), many(4, flower('#ff9fc6'), 'sway', [8, 12], [2, 4], [30, 98], [20, 28])] },
  news: { skies: [['#2456a6', '#8ec5ee'], ['#0f6e78', '#a7e3cf'], ['#7a3b8f', '#f2b48f']], floor: hills('#4f7f9c', '#345f7d'), things: [clouds,
    hero(70, [G('rotate(-5 50 50)', R(14, 10, 72, 82, '#d9d3c2', 4)), 'sway', 5], [R(16, 8, 70, 82, '#fbf8ee', 4) + R(24, 16, 54, 11, '#26344f', 2) + R(24, 34, 26, 22, '#7fb6de', 2) + P('M24 56L34 43L41 50L46 46L50 56Z', '#4f9a5b') + L('M56 37H78M56 45H78M56 53H70M24 65H48M24 73H48M24 81H40M56 65H78M56 73H78M56 81H70', '#9aa3b2', 3), 'sway', 5]),
    many(4, plane, 'whoosh', [9, 14], [16, 28], [0, 0], [50, 88])] },
  'week-ahead': { skies: [['#3fa0dd', '#a6dcf2'], ['#7d6be0', '#f3b6cf'], ['#1f9e9a', '#b4e8c8']], floor: hills('#5aa36a', '#3b8558'), line: [L('M0 14Q50 38 100 14', '#fff', 2), 44, 50], things: [clouds,
    ...['#ff6b6b', '#ff9f45', '#ffd84d', '#62cf7b', '#4fc3f7', '#7c8cff', '#e07be0'].map((c, i) => ({ ...put(9 + i * 13.7, 58 - Math.sin((i / 6) * Math.PI) * 7, 24, /** @type {Layer} */ ([P('M22 6H78V86L50 66L22 86Z', c) + R(42, 0, 16, 12, '#fff3d6', 3) + C(50, 38, 11, '#ffffffcc'), 'swing', 2.4 + (i % 3) * 0.4, '50% 0'])), delay: -i * 0.35 })),
    many(1, bird, 'visit', [9, 12], [20, 26], [0, 0], [86, 92])] },
  calendar: { skies: [['#3657b5', '#5d8be0'], ['#8a3f8f', '#dd7a9a'], ['#177a86', '#5cc0a8']], back: R(6, 6, 88, 88, '#ffffff1c', 12), things: [
    many(5, tick, 'pop', [14, 20], [7, 13], [30, 96], [40, 82]), many(3, star, 'pop', [14, 20], [8, 14], [36, 96], [38, 82]), many(2, heart('#ff7f9c'), 'pop', [13, 17], [9, 15], [40, 96], [40, 80]),
    { x: 84, y: 40, size: 44, layers: [[G('rotate(28 50 50)', R(42, 4, 16, 62, '#ffcf4d') + P('M42 66H58L50 88Z', '#f3dcb8') + R(42, 0, 16, 10, '#ff7f7f', 3)), 'write', 3]], hero: true }] },
  reminders: { skies: [['#c96a1b', '#ffc15c'], ['#7447b8', '#f0a35c'], ['#b83c5f', '#ffb27a']], things: [
    { x: 70, y: 28, size: 120, layers: [[ring, 'ripple', 4]] }, { x: 70, y: 28, size: 120, layers: [[ring, 'ripple', 4]], delay: -2 },
    many(5, [paper, G('rotate(-8 50 50)', R(12, 12, 76, 76, '#ffe680', 4) + L('M26 36H74M26 54H60', '#b78d1f', 5)), G('rotate(9 50 50)', R(12, 12, 76, 76, '#ffc0d4', 4) + L('M26 36H74M26 54H60', '#b0587a', 5))], 'bob', [14, 22], [3, 6], [4, 96], [44, 78]),
    hero(60, [C(50, 86, 9, '#a96a12'), 'ring', 3, '50% 10%'], [P('M50 8Q56 8 56 15Q80 22 80 50Q80 66 90 76H10Q20 66 20 50Q20 22 44 15Q44 8 50 8', '#ffd24a') + P('M32 48Q32 30 46 24', '#fff0a8') + R(10, 74, 80, 8, '#e0a21f', 4), 'ring', 3, '50% 10%'])] },
  alarms: { skies: [['#2c2f73', '#ff9a76'], ['#24446e', '#ffc27a'], ['#46285e', '#ff86a0']], floor: boards('#7a5140', '#64402f'), things: [
    put(26, 46, 46, [R(8, 8, 84, 84, '#fff3de', 6) + R(15, 15, 70, 70, '#ffb67a', 3)], [C(50, 66, 17, '#fff0a0'), 'bob', 6], [R(47, 15, 6, 70, '#fff3de') + R(15, 47, 70, 6, '#fff3de')]),
    many(4, zed, 'rise', [9, 15], [5, 8], [34, 60], [34, 44]),
    hero(58, [L('M26 88L18 98M74 88L82 98', '#c23c46', 7) + C(50, 56, 38, '#e8505b') + C(50, 56, 30, '#fffaf0') + each(12, (i) => G(`rotate(${i * 30} 50 56)`, R(49, 29, 2, 6, '#8a94a8'))), 'ring', 2.6, '50% 95%'], [E(24, 18, 15, 11, '#ffcf4d') + E(76, 18, 15, 11, '#ffcf4d') + L('M50 16V6', '#c23c46', 6), 'ring', 2.6, '50% 95%'],
      [hand(40, '#2c3552'), 'spin', 40, '50% 56%'], [hand(32, '#e8505b'), 'spin', 6, '50% 56%'])] },
  school: { skies: [['#1f5a4a', '#2f7a62'], ['#27425f', '#3d6688'], ['#4b3763', '#6d5290']], floor: boards('#a9713f', '#8b5930'), things: [
    put(30, 44, 54, [L('M6 20H34M20 6V34M44 14L64 34M64 14L44 34', '#ffffff66', 3) + L('M6 52Q18 38 30 52T54 52', '#ffffff66', 3)]), many(5, ['A', 'B', 'C', '2', '+', '9'].map((t) => `<text x="50" y="78" font-size="84" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#ffffffb0">${t}</text>`), 'glow', [11, 17], [3, 6], [4, 96], [58, 84]),
    hero(58, [R(14, 78, 74, 16, '#e8505b', 3) + R(20, 60, 66, 16, '#4fa3e0', 3) + R(12, 42, 70, 16, '#5cc07a', 3) + R(76, 81, 10, 10, '#fff8e6') + R(76, 63, 8, 10, '#fff8e6') + R(72, 45, 8, 10, '#fff8e6')], [G('translate(24 2) scale(.42)', apple), 'hop', 5, '45% 42%']),
    put(90, 48, 34, [G('rotate(24 50 50)', R(41, 6, 18, 60, '#ffcf4d') + P('M41 66H59L50 90Z', '#f3dcb8') + P('M46 80H54L50 90Z', '#333') + R(41, 0, 18, 10, '#ff8f9f', 4)), 'write', 2.6])] },
  bags: { skies: [['#4bb0e8', '#c7ecff'], ['#ff9f6e', '#ffe0a8'], ['#6fc7a0', '#e0f5c0']], floor: road, things: [clouds,
    put(0, 26, 46, [R(4, 28, 92, 46, '#ffc928', 9) + each(4, (i) => R(12 + i * 18, 36, 13, 14, '#bfe9ff', 2)) + R(84, 36, 9, 16, '#bfe9ff', 2) + R(4, 56, 92, 4, '#333b4f') + C(26, 76, 10, '#2b3142') + C(74, 76, 10, '#2b3142') + C(26, 76, 4, '#c9d2e0') + C(74, 76, 4, '#c9d2e0'), 'visit', 16]),
    many(3, [apple, G('rotate(30 50 50)', R(40, 4, 20, 92, '#ffd65c', 2) + each(7, (i) => R(40, 12 + i * 12, 8, 2, '#7a5a10'))), C(50, 50, 40, '#fff') + P('M50 30L68 43L61 64H39L32 43Z', '#30384c')], 'dropin', [15, 20], [5, 8], [62, 78], [54, 60]),
    hero(56, [L('M34 20Q34 4 50 4Q66 4 66 20', '#b83259', 6) + R(16, 16, 68, 80, '#ee4d7c', 22) + R(8, 54, 16, 34, '#c93866', 7) + R(76, 54, 16, 34, '#c93866', 7) + R(26, 56, 48, 32, '#ff86a8', 9) + L('M34 66H66', '#b83259', 4) + R(30, 28, 40, 10, '#ffd65c', 5), 'hop', 4, '50% 100%'])] },
  'weather-page': { skies: [['#3f8fd6', '#bfe4f7'], ['#4f78c8', '#ffd9a8'], ['#2f9fc0', '#d0f3e0']], floor: hills('#6fb56c', '#46955c'), things: [
    put(52, 24, 120, [['#ff6b6b', '#ffae4d', '#ffe45c', '#63d08a', '#58b7ff', '#a98bff'].map((c, i) => `<circle cx="50" cy="96" r="${46 - i * 4.2}" fill="none" stroke="${c}" stroke-width="4.4" opacity=".6"/>`).join(''), 'glow', 7]),
    put(88, 62, 34, [rays('#fff0a0aa'), 'spin', 40], [C(50, 50, 26, '#ffd447')]), clouds, many(12, drop, 'fall', [3.5, 6], [1.3, 2.4], [4, 72], [18, 30]),
    hero(58, [P('M6 48Q14 8 50 8Q86 8 94 48Q86 40 79 48Q72 40 64 48Q57 40 50 48Q43 40 36 48Q28 40 21 48Q14 40 6 48', '#ff5f6d') + P('M36 48Q38 14 50 8Q62 14 64 48Q57 40 50 48Q43 40 36 48', '#ffd65c') + L('M50 8V2M50 46V84Q50 94 41 94Q33 94 33 86', '#5a3b48', 4), 'tilt', 4, '50% 90%'])] },
  agenda: { skies: [['#4a9be0', '#ffe0b0'], ['#7058c8', '#ffb39a'], ['#1f8f9a', '#c8efc0']], floor: road, things: [clouds, put(74, 32, 40, [house('#ffe9cf', '#5b7fc0') + lit]),
    many(3, [['#ff6b6b'], ['#ffcf4d'], ['#62cf7b']].map(([c]) => R(46, 6, 5, 94, '#e8edf5', 2) + P('M51 8L94 24L51 42Z', c)), 'wave', [22, 28], [2, 3], [10, 98], [32, 34]),
    put(0, 14, 34, [P('M4 62Q6 48 22 46L34 28H66L80 46Q96 48 96 62V74H4Z', '#ff5f6d') + P('M39 33H50V46H30ZM55 33H63L72 46H55Z', '#cdeeff') + C(26, 76, 11, '#262c3d') + C(74, 76, 11, '#262c3d') + C(26, 76, 4.5, '#cbd4e2') + C(74, 76, 4.5, '#cbd4e2'), 'cross', 13]), many(2, bird, 'visit', [6, 9], [15, 24], [0, 0], [70, 88])] },
  week: { skies: [['#3b2a7a', '#c75f9f'], ['#17406e', '#5fa6c9'], ['#5a2450', '#f08a6a']], floor: flat('#5b3b74', '#8a5aa6'), things: [
    many(3, works, 'burst', [34, 52], [4, 7], [8, 96], [50, 70]), many(5, balloons, 'rise', [15, 24], [11, 18], [3, 60], [0, 8]),
    hero(60, [P('M14 58H86V96H14Z', '#fff0f4') + P('M14 58H86V70Q79 78 72 70Q65 78 58 70Q50 78 42 70Q35 78 28 70Q21 78 14 70Z', '#ff86ab') + R(8, 94, 84, 6, '#dfe6f2', 3) + each(3, (i) => R(29 + i * 19, 38, 5, 21, ['#6fd3ff', '#ffd65c', '#8be28e'][i], 2))], [each(3, (i) => G(`translate(${22.5 + i * 19} 20) scale(.18)`, flame)), 'flicker', 0.7, '50% 38%'])] },
  // ---- kitchen ----
  dinner: { skies: [['#8a3b2e', '#e08a52'], ['#28566b', '#7fb7a8'], ['#5d3768', '#d88a72']], back: `<rect x="1" y="1" width="48" height="48" rx="4" fill="#ffffff14"/><rect x="51" y="1" width="48" height="48" rx="4" fill="#ffffff0c"/><rect x="1" y="51" width="48" height="48" rx="4" fill="#ffffff0c"/><rect x="51" y="51" width="48" height="48" rx="4" fill="#ffffff14"/>`, floor: flat('#3b2a33', '#c9ced8'), things: [
    put(20, 72, 30, [L('M34 0V44', '#d8dfe9', 5) + E(34, 62, 14, 20, '#d8dfe9'), 'swing', 3.4, '34% 0'], [L('M72 0V50M62 50V72M72 50V74M82 50V72M62 50H82', '#d8dfe9', 5), 'swing', 2.8, '72% 0']),
    many(5, puff, 'rise', [16, 28], [4, 7], [58, 82], [60, 66]), many(3, flame, 'flicker', [10, 13], [0.5, 0.9], [62, 80], [32, 33]),
    { x: 70, y: 40, size: 56, layers: [[R(14, 40, 72, 48, '#e2574c', 10) + R(14, 40, 72, 9, '#b93f38', 4) + R(2, 52, 14, 9, '#7c2b2a', 4) + R(84, 52, 14, 9, '#7c2b2a', 4) + E(32, 66, 5, 13, '#ff8f7f')], [P('M12 38Q14 20 50 18Q86 20 88 38Z', '#f07a6c') + R(43, 8, 14, 11, '#7c2b2a', 5), 'rattle', 1.6, '30% 38%']], hero: true }] },
  tomorrow: { skies: [['#0c1440', '#4a4a9a'], ['#150c38', '#7a4a8c'], ['#06243c', '#2f6f86']], floor: flat('#7d4d38', '#a56a4a'), things: [night, put(22, 60, 34, [`<mask id="m"><rect width="100" height="100" fill="#fff"/><circle cx="66" cy="40" r="34" fill="#000"/></mask><circle cx="50" cy="50" r="40" fill="#fff2c4" mask="url(#m)"/>`, 'tilt', 7]),
    many(3, puff, 'rise', [12, 20], [5, 8], [60, 80], [44, 48]), hero(60, [E(50, 90, 46, 8, '#e6ebf4') + C(36, 78, 11, '#e8a04d') + C(54, 74, 14, '#c9713a') + C(70, 80, 9, '#7ac36a')], [P('M10 84Q12 34 50 32Q88 34 90 84Z', '#c3cede') + P('M22 74Q26 46 44 41', '#f5f9ff') + C(50, 27, 7, '#e6ecf5'), 'lift', 7, '92% 84%'])] },
  lists: { skies: [['#2f8f7f', '#bfe8c0'], ['#3a6fc0', '#c5e2f7'], ['#c8693c', '#ffdc9c']], floor: flat('#dfe6ec', '#b7c4d2'), things: [
    ...[0, 1].map((row) => put(22 + row * 50, 42, 60, /** @type {Layer} */ ([each(3, (i) => R(4, 26 + i * 26, 92, 4, '#ffffff70') + each(5, (n) => R(8 + n * 18, 26 + i * 26 - 15, 12, 15, ['#ff8a7a', '#ffd06a', '#7fc8ff', '#9be08f', '#d8a5ff'][(n + i * 2 + row) % 5] + 'b0', 3)))]))),
    many(4, [apple, carrot, tomato, egg], 'dropin', [13, 18], [4, 7], [60, 78], [50, 56]),
    hero(62, [L('M4 18H18L32 70H84', '#39465e', 5) + P('M21 28H96L86 60H30Z', '#5fb0f0') + L('M38 30L43 58M54 30V58M70 30L66 58M25 42H92', '#ffffffb0', 3), 'slide', 5], [C(38, 84, 8, '#39465e') + C(38, 84, 3, '#fff') + C(78, 84, 8, '#39465e') + C(78, 84, 3, '#fff'), 'slide', 5])] },
  stock: { skies: [['#6b4630', '#a87448'], ['#38564c', '#7a9f7c'], ['#4d3f68', '#8f78a8']], floor: boards('#5a3a28', '#472c1d'), line: [R(0, 0, 100, 4, '#e0b27a') + R(0, 96, 100, 4, '#e0b27a'), 35, 38], things: [
    many(4, [R(24, 14, 52, 12, '#c94f43', 4) + R(20, 26, 60, 74, '#ffe0a0cc', 12) + C(40, 60, 9, '#e2574c') + C(60, 72, 9, '#e2574c') + C(56, 48, 9, '#e2574c'), R(20, 14, 60, 86, '#d6dde8', 6) + R(20, 34, 60, 42, '#e2574c') + C(50, 55, 12, '#ffd65c'), R(24, 14, 52, 12, '#4f8f5f', 4) + R(20, 26, 60, 74, '#d5f0b0cc', 12) + E(42, 62, 8, 14, '#5aa84f') + E(60, 66, 8, 14, '#5aa84f')], 'rattle', [26, 32], [3, 6], [12, 92], [73, 73]),
    { x: 68, y: 37, size: 42, layers: [[R(10, 24, 80, 76, '#fff', 14) + E(50, 24, 40, 13, '#f1f4f9') + E(50, 24, 13, 5, '#b59a7a') + L('M90 40V92', '#dfe5ee', 3), 'hop', 5, '50% 100%']], hero: true }, put(88, 37, 36, [R(22, 20, 56, 80, '#4f9fe0', 6) + R(22, 40, 56, 34, '#fff') + L('M34 57H66', '#4f9fe0', 6), 'rattle', 4]), put(30, 37, 34, [R(16, 30, 68, 70, '#eab65c', 8) + P('M16 34Q50 4 84 34Z', '#d39a3e') + L('M34 60H66M34 74H58', '#8a5c14', 5)]),
    put(0, 28, 15, [E(48, 66, 32, 20, '#b9bfcc') + C(80, 62, 14, '#b9bfcc') + C(74, 48, 8, '#e8b8c4') + C(86, 60, 2.5, '#222') + L('M18 70Q0 66 4 48', '#e8b8c4', 4), 'visit', 15])] },
  recipes: { skies: [['#9c4a3c', '#f2b27a'], ['#2c6d66', '#a5d8a8'], ['#4a4590', '#c49be0']], floor: boards('#c08a55', '#a37040'), things: [
    many(6, [tomato, carrot, egg, leaf, spark], 'rise', [10, 16], [6, 10], [50, 92], [48, 54]),
    hero(74, [P('M50 34Q28 20 4 28V88Q28 80 50 94Q72 80 96 88V28Q72 20 50 34', '#8a3f35') + P('M50 32Q30 20 8 27V83Q30 76 50 88Z', '#fffaf0') + P('M50 32Q70 20 92 27V83Q70 76 50 88Z', '#fbf1df') + L('M16 42Q30 38 42 44M16 54Q30 50 42 56M16 66Q28 62 36 66', '#c8b79c', 3) + G('translate(58 38) scale(.28)', tomato)], [P('M50 32Q70 20 92 27V83Q70 76 50 88Z', '#fffdf6') + L('M58 44Q70 38 84 42M58 56Q70 50 84 54', '#d8c9ae', 3), 'page', 5, '50% 50%'])] },
  timers: { skies: [['#12606c', '#5fc7a8'], ['#7a2f4c', '#f58b6a'], ['#2b3c86', '#7ab0f0']], things: [
    { x: 70, y: 18, size: 150, layers: [[each(24, (i) => G(`rotate(${i * 15} 50 50)`, R(49.2, 2, 1.6, i % 6 ? 5 : 10, '#ffffff60'))), 'spin', 60]] },
    put(18, 44, 40, [R(20, 4, 60, 8, '#c98b4c', 3) + R(20, 88, 60, 8, '#c98b4c', 3) + P('M27 12H73Q72 36 54 50Q72 64 73 88H27Q28 64 46 50Q28 36 27 12', '#e3f6ff80') + P('M33 26H67Q62 38 50 47Q38 38 33 26', '#ffd37a') + P('M31 88Q36 66 50 66Q64 66 69 88Z', '#ffd37a') + L('M50 48V68', '#ffd37a', 2.5), 'turn', 9]),
    hero(66, [R(43, 2, 14, 12, '#e8edf5', 3) + G('rotate(42 50 56)', R(45, 6, 10, 10, '#e8edf5', 2)) + C(50, 56, 40, '#f5f8fc') + C(50, 56, 33, '#25375c') + each(12, (i) => G(`rotate(${i * 30} 50 56)`, R(49, 26, 2, 6, '#9fc0ee')))], [P('M50 56V26A30 30 0 0 1 80 56Z', '#57d6a7b0'), 'spin', 12, '50% 56%'], [hand(30, '#ff7a6b'), 'spin', 4, '50% 56%'])] },
  videos: { skies: [['#7a1f2e', '#e8604f'], ['#31326f', '#d8608f'], ['#1f4f63', '#f0935c']], floor: flat('#3a2a33', '#d5dae3'), things: [
    put(14, 62, 44, [P('M40 24L-6 110H78Z', '#fff4c230') + G('rotate(20 40 20)', R(24, 4, 32, 20, '#2b3142', 5)), 'tilt', 6, '40% 10%']), put(94, 62, 44, [P('M60 24L20 110H104Z', '#fff4c230') + G('rotate(-20 60 20)', R(44, 4, 32, 20, '#2b3142', 5)), 'tilt', 7, '60% 10%']),
    put(26, 40, 34, [R(8, 34, 58, 42, '#2b3142', 7) + P('M66 48L92 36V74L66 62Z', '#3d465c') + C(24, 24, 14, '#3d465c') + C(50, 24, 14, '#3d465c') + L('M36 76L22 100M40 76L54 100', '#3d465c', 5)], [C(57, 42, 4, '#ff4d4d'), 'glow', 1]),
    many(3, puff, 'rise', [12, 18], [5, 8], [60, 78], [44, 48]), many(2, flame, 'flicker', [9, 12], [0.5, 0.8], [62, 72], [31, 32]),
    { x: 70, y: 37, size: 58, layers: [[E(40, 58, 28, 8, '#f6cf86') + E(40, 56, 24, 6, '#e3a34f'), 'toss', 2.8, '40% 58%'], [P('M6 66H74Q72 88 56 90H24Q8 88 6 66', '#30384c') + R(72, 68, 28, 8, '#a2653b', 4), 'nudge', 2.8, '40% 80%']], hero: true }] },
  // ---- family ----
  notes: { skies: [['#a5713f', '#c68f58'], ['#3f6f63', '#6fa38c'], ['#5a4a86', '#8c78bc']], back: C(20, 26, 2, '#0000001c') + C(64, 12, 1.6, '#ffffff22') + C(82, 58, 2, '#0000001c') + C(40, 74, 1.6, '#ffffff22') + C(10, 88, 2, '#0000001c'), things: [
    ...[['#ffe37a', 88, 62, 40], ['#ffb3cc', 64, 50, 34], ['#a8dcff', 92, 18, 36], ['#c8f0a8', 68, 8, 32], ['#ffd0a0', 40, 66, 28]].map(([c, x, y, s], i) => ({ ...put(Number(x), Number(y), Number(s), /** @type {Layer} */ ([G(`rotate(${[-4, 5, 3, -6, 4][i]} 50 10)`, R(8, 10, 84, 84, String(c), 3) + [G('translate(28 30) scale(.44)', heart('#ff6f8f')), L('M22 40H78M22 56H70M22 72H54', '#a85676', 5), G('translate(26 28) scale(.48)', star), L('M24 62Q40 34 54 58T80 46', '#4c8a3c', 6), L('M22 40H78M22 56H62', '#a86a30', 5)][i]) + C(50, 12, 8, ['#e8505b', '#4f8fe0', '#ffb32e', '#8b5cf0', '#38b27a'][i]) + C(47, 9, 2.6, '#ffffffb0'), 'swing', 3 + i * 0.5, '50% 12%'])), delay: -i * 0.8, hero: !i })), many(1, plane, 'visit', [18, 22], [14, 18], [0, 0], [50, 70])] },
  whiteboard: { skies: [['#e9eef6', '#c3cfe0'], ['#24453d', '#33655a'], ['#fbe9cf', '#e8c79c']], things: [
    many(5, ['#ff7f9c', '#6fd3ff', '#ffd65c', '#8be28e', '#b79bff'].map((c) => P('M50 14Q70 6 74 26Q96 32 84 52Q92 74 68 76Q56 94 42 80Q16 84 20 60Q4 44 24 34Q30 10 50 14', c)), 'splat', [20, 34], [7, 12], [3, 60], [34, 84]),
    { x: 62, y: 42, size: 60, layers: [[L('M10 80L34 46L58 80M20 66H48', '#ff6b6b', 5), 'glow', 5], [L('M66 30Q80 14 90 30Q96 46 78 52Q60 46 66 30M78 52V80M66 66L78 58L90 66', '#4f8fe0', 5), 'glow', 7]] },
    { x: 78, y: 40, size: 66, layers: [[G('rotate(38 50 50)', R(38, 8, 24, 58, '#3fbf72') + R(38, 20, 24, 6, '#2c9455') + R(38, 54, 24, 6, '#2c9455') + P('M40 66H60L53 86H47Z', '#3fbf72') + R(38, 2, 24, 8, '#2c9455', 3)), 'scribble', 4]], hero: true }] },
  voice: { skies: [['#3a2a8c', '#b85fd0'], ['#0f4f78', '#4fc0d8'], ['#8c2a58', '#ff8f7a']], things: [
    { x: 70, y: 22, size: 120, layers: [[ring, 'ripple', 4]] }, { x: 70, y: 22, size: 120, layers: [[ring, 'ripple', 4]], delay: -1.33 }, { x: 70, y: 22, size: 120, layers: [[ring, 'ripple', 4]], delay: -2.66 },
    many(9, R(36, 0, 28, 100, '#ffffff70', 14), 'bars', [18, 34], [0.7, 1.7], [2, 50], [40, 40]), many(3, [speech('#6fd3ff'), speech('#ff9fc0'), speech('#8be2a0')], 'rise', [14, 20], [8, 13], [80, 98], [30, 40]),
    hero(62, [R(34, 4, 32, 56, '#eef3fa', 16) + L('M36 20H64M36 30H64M36 40H64', '#a9b8d0', 3) + R(34, 44, 32, 6, '#ff6b81') + L('M22 40V46A28 28 0 0 0 78 46V40M50 76V92M32 94H68', '#d3dcea', 6), 'sway', 3])] },
  feelings: { skies: [['#ff8fa3', '#ffd6a0'], ['#7c6bea', '#ffb0d0'], ['#28a5a0', '#ffe39a']], things: [
    many(6, [heart('#ff5f80'), heart('#fff'), heart('#ffc94d')], 'rise', [8, 15], [6, 11], [2, 98], [0, 10]),
    { ...put(22, 50, 38, [face('#7fd0ff', 'M34 68Q50 60 66 68'), 'bob', 3.4]), delay: -1 }, { ...put(46, 44, 34, [face('#ff9f8a', 'M36 66H64'), 'tilt', 3]), delay: -2 }, { ...put(93, 64, 30, [face('#9be08f', 'M34 60Q50 76 66 60'), 'hop', 4]), delay: -1.5 },
    hero(58, [C(50, 50, 44, '#ffd84a') + E(28, 60, 8, 5, '#ff9f7a') + E(72, 60, 8, 5, '#ff9f7a') + P('M28 58H72Q68 82 50 82Q32 82 28 58', '#6b3b1a') + P('M38 76Q50 68 62 76Q56 82 50 82Q44 82 38 76', '#ff7f8f'), 'bob', 3], [E(36, 40, 5, 8, '#4a3415') + E(64, 40, 5, 8, '#4a3415'), 'blinkbob', 3, '50% 40%'])] },
  chores: { skies: [['#2f8fb8', '#a9e2e6'], ['#5b6fc8', '#d3c6f5'], ['#3a9b78', '#d5f0b8']], floor: boards('#c9935c', '#ab7743'), things: [
    put(16, 54, 40, [R(8, 8, 84, 84, '#fff', 6) + R(15, 15, 32, 32, '#d6f3ff') + R(53, 15, 32, 32, '#d6f3ff') + R(15, 53, 32, 32, '#d6f3ff') + R(53, 53, 32, 32, '#d6f3ff')], [L('M24 40L40 22M62 78L78 60', '#fff', 5), 'glow', 3]), many(8, bubble, 'rise', [7, 15], [5, 10], [40, 98], [24, 40]), many(4, spark, 'glow', [6, 10], [1.5, 3], [4, 96], [44, 84]),
    put(88, 32, 34, [P('M14 34H86L78 96H22Z', '#ff7a6b') + E(50, 34, 36, 9, '#d6f5ff') + L('M14 34Q50 -10 86 34', '#dfe6f0', 4) + C(36, 30, 8, '#fff') + C(52, 27, 10, '#fff') + C(66, 31, 7, '#fff')]),
    { x: 62, y: 30, size: 70, layers: [[G('rotate(14 50 50)', R(47, -4, 6, 62, '#a8683c', 3) + R(38, 56, 24, 9, '#4f8fe0', 3) + P('M38 65H62L72 96H28Z', '#f3c766') + L('M40 72L36 92M50 72V92M60 72L64 92', '#c99532', 3)), 'sweep', 1.9, '56% 0']], hero: true }] },
  routines: { skies: [['#ffb27a', '#8fd0f0'], ['#f58fa0', '#7f8fe0'], ['#ffd27a', '#6fc8b8']], floor: hills('#5f9f78', '#3f8062'), things: [
    { x: 56, y: -32, size: 190, layers: [[each(2, (i) => G(`rotate(${i * 180} 50 50)`, i ? C(50, 14, 9, '#eef2ff') + C(54, 11, 7, '#7f8fd0') : G('translate(34 -2) scale(.32)', rays('#fff0a080')) + C(50, 14, 9, '#ffd447'))), 'spin', 24]] },
    many(6, dot, 'glow', [2, 4], [2, 4], [4, 96], [60, 94]), hero(56, [house('#fff3e0', '#7a6be0')], [lit, 'glow', 5]), many(2, puff, 'rise', [9, 14], [5, 8], [80, 84], [58, 60]), put(20, 30, 32, [R(44, 50, 12, 50, '#7a5236', 3) + C(50, 34, 32, '#5cb877') + C(36, 44, 18, '#6fca88'), 'sway', 4])] },
  rewards: { skies: [['#7a3fc8', '#ff8fb8'], ['#1f6fb8', '#7fe0d0'], ['#b8432f', '#ffc95c']], floor: flat('#ffffff30', '#ffffff60'), things: [
    { x: 70, y: -20, size: 200, layers: [[rays('#ffffff26'), 'spin', 50]] }, many(12, confetti, 'fall', [4, 7], [4, 8], [2, 98], [0, 10]),
    { ...put(24, 34, 40, [R(12, 40, 76, 58, '#4fb8f0', 5) + R(44, 40, 12, 58, '#ffd65c')], [R(6, 26, 88, 18, '#6fcaf8', 5) + R(44, 26, 12, 18, '#ffd65c') + P('M50 26Q26 24 28 10Q42 2 50 26Q58 2 72 10Q74 24 50 26', '#ffd65c'), 'lid', 4, '50% 44%']) },
    hero(56, [L('M24 18H8Q8 46 30 48M76 18H92Q92 46 70 48', '#e0a21f', 7) + P('M22 8H78Q80 58 50 62Q20 58 22 8', '#ffcb3d') + P('M31 14H40Q38 44 46 54Q32 46 31 14', '#fff0a8') + R(44, 60, 12, 18, '#e0a21f') + R(28, 78, 44, 16, '#8a5230', 4), 'hop', 4, '50% 100%'], [G('translate(38 20) scale(.24)', star), 'hop', 4, '50% 100%']), many(3, star, 'glow', [9, 14], [1.4, 3], [44, 98], [52, 86])] },
  money: { skies: [['#c84f86', '#ffc3b0'], ['#2c7a8c', '#a5e6c0'], ['#5a4fb8', '#e0a8f0']], floor: flat('#8a5136', '#ad6b48'), things: [
    many(5, coin, 'fall', [8, 13], [4, 8], [3, 52], [4, 20]), put(20, 34, 32, [each(4, (i) => E(36, 90 - i * 11, 28, 9, '#c9891a') + E(36, 87 - i * 11, 28, 9, '#ffd257')) + each(2, (i) => E(80, 92 - i * 11, 20, 7, '#c9891a') + E(80, 89 - i * 11, 20, 7, '#ffd257'))]),
    { x: 70, y: 58, size: 24, layers: [[coin, 'dropin', 2.6]] },
    hero(64, [R(26, 78, 11, 18, '#e8708f', 4) + R(62, 78, 11, 18, '#e8708f', 4) + E(50, 60, 40, 29, '#ff9db5') + P('M66 34L82 22L84 46Z', '#e8708f') + E(88, 62, 9, 12, '#ffb9ca') + C(87, 59, 2, '#a8445f') + C(87, 66, 2, '#a8445f') + R(40, 31, 22, 5, '#a8445f', 2.5) + L('M10 58Q0 50 6 44', '#e8708f', 5) + E(32, 48, 9, 6, '#ffc9d6'), 'nod', 2.6, '50% 100%'], [E(72, 52, 3.5, 5, '#4a2030'), 'blink', 4, '72% 52%'])] },
  votes: { skies: [['#2f5fc0', '#8fd0f5'], ['#a83f5f', '#ffb58a'], ['#2f7f6a', '#c0e8a0']], floor: flat('#3d4a66', '#5d6d8f'), things: [
    ...['#ff8a7a', '#ffd06a', '#7fd8a0', '#c8a0ff'].map((c, i) => ({ ...put(10 + i * 14, 30, 34, /** @type {Layer} */ ([R(36, 44, 28, 56, c) + R(32, 16, 36, 36, '#f6c9a0', 12) + each(4, (n) => R(32 + n * 9.4, 2, 8, 24, '#f6c9a0', 4)) + G('rotate(38 70 40)', R(62, 26, 9, 22, '#f6c9a0', 4)), 'raise', 3 + (i % 3)])), delay: -i * 1.3 })),
    { x: 74, y: 60, size: 34, layers: [[R(22, 8, 56, 84, '#fffdf5', 4) + G('translate(30 26) scale(.4)', tick), 'dropin', 3.4]] }, hero(56, [P('M8 40L18 28H82L92 40Z', '#dfe7f2') + R(32, 32, 36, 4, '#2b3550', 2) + R(8, 40, 84, 58, '#b8c6dc', 5) + G('translate(32 50) scale(.36)', tick)]), many(3, star, 'glow', [7, 11], [2, 4], [50, 98], [66, 88])] },
  wishes: { skies: [['#b82f6f', '#ff9fb0'], ['#5a3fb0', '#ffa8d8'], ['#1f7f98', '#ffd0b8']], floor: hills('#ffffff38', '#ffffff50'), things: [
    many(7, [heart('#ff5f80'), heart('#ffd0dc'), star], 'rise', [7, 13], [6, 11], [2, 98], [0, 20]), many(2, balloons, 'bob', [30, 38], [3, 5], [8, 34], [40, 54]),
    hero(60, [R(14, 46, 72, 52, '#ff5f80', 5) + R(43, 46, 14, 52, '#fff0c2') + G('translate(18 58) scale(.2)', heart('#ffc0d0')) + G('translate(63 70) scale(.2)', heart('#ffc0d0'))], [R(8, 30, 84, 19, '#ff7f98', 5) + R(43, 30, 14, 19, '#fff0c2') + P('M50 30Q18 30 22 12Q40 0 50 30Q60 0 78 12Q82 30 50 30', '#fff0c2'), 'lid', 3.6, '50% 48%']), many(4, spark, 'glow', [7, 12], [1.2, 2.6], [50, 96], [66, 90])] },
  contacts: { skies: [['#1f6f78', '#7fd8b8'], ['#4a3f9c', '#a8a0f0'], ['#a8503c', '#ffc890']], floor: flat('#6b4a3c', '#8c6450'), things: [
    many(4, ['#ff8a7a', '#5fb8f0', '#ffc04d', '#a088f0'].map(card), 'bob', [24, 32], [3, 6], [6, 56], [42, 78]), many(3, L('M20 70Q50 30 80 70', '#ffffffb0', 8), 'rise', [10, 15], [2.5, 4], [66, 76], [66, 70]),
    hero(60, [P('M20 56Q24 42 36 42H64Q76 42 80 56L88 92H12Z', '#e8505b') + C(50, 68, 16, '#fff3e0') + each(8, (i) => G(`rotate(${i * 45} 50 68)`, C(50, 57, 2.6, '#8a3038'))) + C(50, 68, 5, '#e8505b')], [P('M4 40Q6 16 50 16Q94 16 96 40Q96 50 84 50Q74 50 74 38Q50 30 26 38Q26 50 16 50Q4 50 4 40', '#c93a48'), 'ring', 2.6, '50% 40%'])] },
  medicines: { skies: [['#1f7f8c', '#a0e6d8'], ['#3f5fb8', '#b8d8ff'], ['#8a4f8f', '#ffc0d0']], floor: flat('#e8f0f5', '#c0d0dc'), line: [L('M0 50H12L16 26L22 78L27 34L31 50H48L52 26L58 78L63 34L67 50H100', '#ffffff90', 3), 50, 34], things: [
    many(6, ['#ff6b7a', '#ffb84d', '#5fb8f0', '#7fd08a'].map(pill), 'fall', [9, 14], [6, 11], [2, 56], [0, 20]),
    put(90, 62, 30, [C(50, 50, 44, '#ffffffe0') + P('M40 22H60V40H78V60H60V78H40V60H22V40H40Z', '#ff5f6d'), 'pulse', 1.4]), hero(56, [R(22, 24, 56, 74, '#ffa53d', 9) + R(22, 44, 56, 34, '#fff') + P('M45 50H55V56H61V66H55V72H45V66H39V56H45Z', '#ff5f6d')], [R(18, 6, 64, 20, '#f4f7fb', 5) + L('M30 10V22M42 10V22M54 10V22M66 10V22', '#c3cfdd', 3), 'lid', 4, '50% 26%'])] },
  // ---- house ----
  smarthome: { skies: [['#0d1748', '#4f4fa8'], ['#0b2f48', '#3f86a0'], ['#2a1248', '#a0508c']], floor: hills('#2c5560', '#1f4350'), things: [night,
    { ...put(66, 66, 44, [each(3, (i) => L(`M${30 - i * 12} ${64 - i * 14}Q50 ${46 - i * 20} ${70 + i * 12} ${64 - i * 14}`, '#7ff0e0', 5)), 'glow', 1.8]) }, hero(62, [house('#f2e2cc', '#c85a4c')], [lit, 'glow', 3]),
    { ...put(20, 58, 38, [L('M50 0V40', '#ffffff80', 3) + G('translate(20 38) rotate(180 30 31) scale(.6)', bulb), 'swing', 4, '50% 0']) }, put(94, 34, 34, [R(47, 30, 6, 70, '#56627c') + E(50, 26, 18, 8, '#56627c')], [`<path d="M32 30H68L94 100H6Z" fill="#ffe99a" opacity=".45"/>`, 'glow', 2.6]), many(3, P('M58 4L20 56H46L38 96L80 40H54Z', '#ffdf5e'), 'glow', [8, 12], [1, 2.2], [38, 98], [54, 84])] },
  dots: { skies: [['#0a2f6b', '#2fa0d8'], ['#2a1a6b', '#7f6bf0'], ['#063f4a', '#2fc0a0']], floor: boards('#6b4733', '#553625'), things: [
    { x: 70, y: 0, size: 130, layers: [[ring, 'ripple', 3.6]] }, { x: 70, y: 0, size: 130, layers: [[ring, 'ripple', 3.6]], delay: -1.8 }, many(6, [note, L('M10 50Q30 20 50 50T90 50', '#bff0ff', 8)], 'rise', [10, 15], [5, 9], [4, 98], [40, 50]),
    hero(66, [E(50, 88, 40, 10, '#00000040') + E(50, 66, 42, 26, '#26334d') + E(50, 58, 42, 26, '#3b4c6e') + E(50, 56, 34, 20, '#2b3854') + C(50, 47, 3, '#8fa4c8') + C(50, 65, 3, '#8fa4c8') + C(37, 56, 3, '#8fa4c8') + C(63, 56, 3, '#8fa4c8')], [`<ellipse cx="50" cy="57" rx="39" ry="23.5" fill="none" stroke="#4fe0ff" stroke-width="5"/>`, 'glow', 1.6]), put(20, 36, 34, [P('M28 60H72L66 98H34Z', '#d87a4c') + P('M50 60Q20 50 22 18Q48 26 50 60Q52 26 78 18Q80 50 50 60', '#5cc07a'), 'sway', 4])] },
  bins: { skies: [['#5fa8d8', '#e8dcb0'], ['#e08a5c', '#ffdf9f'], ['#4f7fc8', '#c8e8d0']], floor: road, things: [clouds, put(12, 34, 38, [house('#ffe6cc', '#8a6be0')]),
    put(0, 18, 54, [R(4, 22, 62, 48, '#3fa86a', 6) + R(10, 30, 50, 5, '#2f8a55') + R(10, 42, 50, 5, '#2f8a55') + P('M66 34H84L96 52V70H66Z', '#f4f7fb') + P('M72 40H82L89 52H72Z', '#a8dcf5') + C(22, 74, 11, '#262c3d') + C(78, 74, 11, '#262c3d') + C(22, 74, 4, '#cbd4e2') + C(78, 74, 4, '#cbd4e2'), 'visit', 18]),
    ...[['#3f9f5f', '#2f7f4a', 56], ['#4f7fd0', '#3a62a8', 88]].map(([a, b, x], i) => ({ ...put(Number(x), 33, 44, /** @type {Layer} */ ([P('M18 30H82L74 94H26Z', String(a)) + L('M36 40L39 84M50 40V84M64 40L61 84', String(b), 4) + C(28, 94, 6, '#262c3d')]), /** @type {Layer} */ ([R(12, 20, 76, 12, String(b), 5) + R(38, 13, 24, 8, String(b), 4), 'flap', 4, '14% 30%'])), delay: -i * 1.7, hero: !i })), many(6, leaf, 'leaf', [6, 10], [6, 11], [4, 98], [8, 24])] },
  emergency: { skies: [['#2a0f2e', '#a82f4a'], ['#101c4a', '#7f2f6a'], ['#3a1220', '#d8553f']], floor: road, things: [night,
    { x: 74, y: -12, size: 190, layers: [[P('M50 50L6 12V-6L50 44Z', '#ff6b6b48') + P('M50 50L94 88V106L50 56Z', '#6bb8ff48'), 'spin', 3.2]] },
    put(0, 14, 48, [R(4, 26, 64, 44, '#fff', 6) + P('M68 38H82L96 54V70H68Z', '#fff') + P('M73 43H81L89 54H73Z', '#a8dcf5') + R(4, 52, 92, 7, '#ff4d5e') + P('M30 32H38V40H46V48H38V56H30V48H22V40H30Z', '#ff4d5e') + C(22, 74, 10, '#262c3d') + C(78, 74, 10, '#262c3d') + R(56, 19, 12, 8, '#4fa8ff', 3), 'visit', 14]),
    hero(58, [P('M22 76V44Q22 14 50 14Q78 14 78 44V76Z', '#ff4d5e') + P('M32 70V46Q32 26 46 23', '#ff98a2') + R(12, 74, 76, 20, '#39425a', 6)], [C(50, 50, 13, '#fff3b0') + `<circle cx="50" cy="50" r="24" fill="#fff3b0" opacity=".4"/>`, 'glow', 0.8])] },
  parcels: { skies: [['#4fa8e0', '#d5effa'], ['#f0945c', '#ffe3ae'], ['#6f78d0', '#f5c8d8']], floor: road, things: [clouds, put(16, 32, 40, [house('#fff0dc', '#4f9f8a') + lit]),
    { x: 40, y: 30, size: 34, layers: [[P('M6 44Q8 6 50 6Q92 6 94 44Q80 34 65 44Q50 34 35 44Q20 34 6 44', '#ff7a8a') + P('M35 44Q38 10 50 6Q62 10 65 44Q50 34 35 44', '#fff3e0') + L('M8 44L42 70M92 44L58 70', '#fff', 2) + G('translate(32 62) scale(.36)', box), 'float', 12]] },
    { x: 70, y: 18, size: 74, layers: [[R(4, 24, 62, 48, '#ffb23d', 6) + G('translate(22 34) scale(.28)', box) + P('M66 34H82L97 54V72H66Z', '#ffc766') + P('M72 40H81L90 54H72Z', '#c5ecff') + R(4, 64, 93, 6, '#d98a1a'), 'drive', 0.5], [C(24, 76, 11, '#262c3d') + L('M24 68V84M16 76H32', '#cbd4e2', 3), 'spin', 0.9, '24% 76%'], [C(78, 76, 11, '#262c3d') + L('M78 68V84M70 76H86', '#cbd4e2', 3), 'spin', 0.9, '78% 76%']], hero: true }, many(4, R(0, 46, 100, 7, '#ffffffa0', 4), 'whoosh', [14, 24], [0.9, 1.6], [0, 0], [24, 58])] },
  plants: { skies: [['#5fc0e8', '#e5f7c8'], ['#ffb27a', '#fff0b0'], ['#4fb0a0', '#d8f5d0']], floor: hills('#6fb35c', '#4a8f48'), things: [put(12, 64, 36, [rays('#fff3a0a0'), 'spin', 40], [C(50, 50, 24, '#ffd84a')]),
    many(5, ['#ff7f9c', '#ffb23d', '#b78bff', '#ff6b5e'].map((c) => L('M50 100V44', '#3f8f4a', 6) + P('M50 84Q30 82 26 64Q46 66 50 84M50 74Q70 72 74 54Q54 56 50 74', '#5cb85c') + G('translate(20 0) scale(.6)', flower(c))), 'sway', [30, 44], [2.4, 4.4], [4, 62], [28, 34]),
    many(5, drop, 'drip', [4, 6], [1, 1.6], [50, 60], [38, 44]), { x: 78, y: 46, size: 56, layers: [[P('M34 40H86V90H34Z', '#4fa8d8') + E(60, 40, 26, 7, '#3a84b0') + L('M34 74L6 42M2 48L12 36', '#3a84b0', 7) + L('M86 48Q106 60 86 80M42 36Q60 6 80 36', '#3a84b0', 6), 'pour', 4, '60% 60%']], hero: true }, many(2, butterfly, 'flutter', [11, 15], [9, 14], [16, 56], [62, 76])] },
  info: { skies: [['#2f5f8f', '#8fc8e0'], ['#5f4a8c', '#c8a8e0'], ['#2f7868', '#b0dca8']], floor: flat('#55627a', '#7787a3'), things: [
    put(92, 54, 50, [gear('#ffffff40'), 'spin', 18]), put(40, 62, 38, [gear('#ffffff30'), 'back', 13]),
    put(20, 48, 40, [P('M6 40H54Q74 40 74 62H54Q54 58 48 58H6Z', '#d3dce8') + R(28, 24, 10, 18, '#b2bfd0') + R(14, 14, 38, 11, '#ff7a6b', 5) + R(0, 34, 10, 30, '#b2bfd0', 3)], [G('translate(54 62) scale(.2)', drop), 'plop', 1.8]),
    hero(62, [R(14, 10, 72, 88, '#b8763f', 8) + R(22, 20, 56, 72, '#fffdf5', 3) + R(34, 4, 32, 14, '#c3cddb', 5) + each(3, (i) => R(29, 34 + i * 18, 11, 11, '#dfe7f0', 3) + L(`M47 ${40 + i * 18}H70`, '#a9b8cc', 4)), 'sway', 5], [L('M31 40L34 43L40 34', '#38b27a', 4) + L('M31 58L34 61L40 52', '#38b27a', 4) + L('M31 76L34 79L40 70', '#38b27a', 4), 'swayglow', 5, '50% 100%'])] },
  bills: { skies: [['#1f6a55', '#8fd8a0'], ['#3f4a98', '#a0c0f5'], ['#8a4a2f', '#ffcc88']], floor: flat('#4a3a4a', '#6d566d'), things: [
    many(4, banknote, 'leaf', [14, 20], [7, 12], [3, 58], [10, 30]), put(24, 34, 32, [each(5, (i) => E(50, 90 - i * 11, 34, 10, '#c9891a') + E(50, 87 - i * 11, 34, 10, '#ffd257')), 'nod', 4]), many(3, coin, 'hop', [10, 13], [3, 5], [40, 56], [34, 34]),
    { x: 74, y: 40, size: 60, layers: [[P('M26 4H74V84L66 78L58 84L50 78L42 84L34 78L26 84Z', '#fffdf5') + L('M34 20H66M34 32H56M34 44H62M34 56H50', '#9fb0c8', 4) + L('M58 66H66', '#38b27a', 5), 'print', 6]] }, { x: 74, y: 33, size: 60, layers: [[R(8, 56, 84, 42, '#39465e', 8) + R(20, 56, 60, 5, '#1c2436', 2) + each(8, (i) => R(20 + (i % 4) * 16, 68 + Math.floor(i / 4) * 13, 11, 9, i === 7 ? '#57d6a7' : '#8fa3c0', 2))]], hero: true }] },
  hub: { skies: [['#a8472f', '#ffbe7a'], ['#2f5a8c', '#a0d8e8'], ['#5a3f80', '#f0a8b8']], floor: boards('#94683f', '#7a5230'), things: [
    put(88, 60, 44, [gear('#ffffff30'), 'spin', 16]), many(4, [house('#ffffff50', '#ffffff70'), heart('#ffffff60'), star], 'bob', [16, 24], [3, 6], [4, 50], [50, 78]),
    ...[[56, 'M50 6V70M36 6Q36 26 50 28Q64 26 64 6', '#dfe7f2'], [70, 'M50 28V90M28 18H74V28H28Z', '#ffcf5c'], [84, 'M50 4V54', '#7fd0ff']].map(([x, d, c], i) => ({ ...put(Number(x), 46, 42, /** @type {Layer} */ ([L(String(d), String(c), 10) + (i === 2 ? R(40, 50, 20, 44, '#ff8a5c', 8) : ''), 'peek', 4])), delay: -i * 1.2 })),
    { x: 70, y: 32, size: 58, layers: [[L('M34 48V34H66V48', '#8f2f2a', 6) + R(4, 46, 92, 50, '#e0483f', 7) + R(4, 60, 92, 6, '#b5352f') + R(40, 56, 20, 16, '#ffd65c', 3)]], hero: true }] },
  guests: { skies: [['#3f4f9c', '#f5a88c'], ['#1f6f78', '#ffd89a'], ['#7a3f78', '#ffb8a8']], floor: boards('#a87850', '#8c603c'), things: [
    { x: 68, y: 32, size: 74, layers: [[R(20, 2, 60, 98, '#fff3e0', 3) + R(26, 8, 48, 92, '#ffe9a0')], [G('translate(32 34) scale(.36)', face('#ffd84a', 'M32 62Q50 80 68 62')) + P('M34 100Q36 70 50 70Q64 70 66 100Z', '#5fb8f0'), 'bob', 2.6], [R(26, 8, 48, 92, '#c8513f') + R(32, 16, 36, 30, '#a83e30', 2) + R(32, 54, 36, 36, '#a83e30', 2) + C(68, 54, 3.4, '#ffd65c'), 'door', 7, '26% 50%']], hero: true }, put(68, 27, 40, [E(50, 90, 48, 9, '#4f8f6a')]),
    { ...put(22, 46, 42, [R(32, 40, 40, 44, '#ffce9a', 14) + each(4, (i) => R(31 + i * 10.5, 10 + Math.abs(1.5 - i) * 5, 9, 42, '#ffce9a', 4.5)) + G('rotate(-44 32 62)', R(26, 38, 10, 30, '#ffce9a', 5)) + R(36, 80, 32, 20, '#5fb8f0'), 'wave', 1.2, '50% 100%']) }, many(3, [heart('#ffd0dc'), spark], 'rise', [7, 11], [5, 9], [4, 98], [36, 50]), put(94, 62, 26, [L('M10 42Q50 6 90 42M28 60Q50 40 72 60', '#fff', 9) + C(50, 80, 9, '#fff'), 'glow', 2])] },
  'lock-screen': { skies: [['#0c1a50', '#5a5fc0'], ['#06303f', '#2f8f98'], ['#2f1450', '#c0609a']], things: [night, many(3, P('M50 6L90 20V52Q86 82 50 96Q14 82 10 52V20Z', '#ffffff1c'), 'pulse', [30, 44], [4, 7], [6, 50], [40, 66]),
    { ...put(24, 48, 38, [`<circle cx="50" cy="22" r="16" fill="none" stroke="#ffd65c" stroke-width="8"/>${L('M50 38V92M50 74H66M50 88H62', '#ffd65c', 8)}`, 'swing', 2.6, '50% 6%']) }, { x: 70, y: 22, size: 110, layers: [[ring, 'ripple', 5]] },
    hero(60, [L('M30 50V30Q30 8 50 8Q70 8 70 30V50', '#e3ebf6', 10), 'unlock', 6, '70% 50%'], [R(14, 44, 72, 52, '#ffc53d', 12) + R(22, 52, 56, 6, '#ffe08a', 3) + C(50, 68, 7, '#7a4f0c') + R(47, 70, 6, 15, '#7a4f0c', 3)])] },
  files: { skies: [['#3f5a98', '#a8c8f0'], ['#8a5a2f', '#ffd898'], ['#2f7078', '#a8e0c8']], floor: flat('#5a4a3c', '#786350'), things: [
    many(5, paper, 'leaf', [13, 19], [7, 12], [3, 56], [12, 34]), many(3, P('M6 20H38L46 32H94V84H6Z', '#ffcf5c') + P('M6 42H94V84H6Z', '#ffe08f'), 'bob', [20, 28], [3, 5], [6, 46], [44, 72]),
    hero(66, [R(20, 4, 60, 94, '#7f90ad', 5) + R(25, 9, 50, 26, '#64748f', 3) + R(25, 39, 50, 26, '#64748f', 3) + R(25, 69, 50, 25, '#a3b3cd', 3) + R(42, 78, 16, 5, '#5a6985', 2)], [R(25, 9, 50, 26, '#a3b3cd', 3) + R(42, 18, 16, 5, '#5a6985', 2), 'drawer', 5, '50% 22%'], [each(4, (i) => R(28 + i * 11, 34, 10, 12, ['#ffd65c', '#ff8a7a', '#8be2a0', '#8fd0ff'][i], 2)) + R(25, 40, 50, 26, '#a3b3cd', 3) + R(42, 49, 16, 5, '#5a6985', 2), 'drawer', 5, '50% 52%'])] },
  // ---- apps and media ----
  browser: { skies: [['#070d38', '#3f58b8'], ['#1c0a40', '#8f4fc0'], ['#032a3a', '#2f98a8']], things: [night, { x: 68, y: 26, size: 72, layers: [[C(50, 50, 40, '#3f9fe8') + C(38, 36, 22, '#6fc0f8')], [P('M22 30Q34 16 46 24Q50 36 38 42Q38 54 28 52Q16 46 22 30M58 46Q74 38 84 52Q80 74 66 80Q58 72 60 62Q52 56 58 46M54 16Q68 14 74 26Q64 32 56 26Z', '#6fce7c'), 'slide', 7], [`<circle cx="50" cy="50" r="40" fill="none" stroke="#bfe6ff" stroke-width="2"/>`]], hero: true },
    { x: 68, y: 8, size: 104, layers: [[`<ellipse cx="50" cy="50" rx="48" ry="48" fill="none" stroke="#ffffff40" stroke-width="1" stroke-dasharray="4 4"/>` + G('translate(40 -8) scale(.2)', R(34, 30, 32, 40, '#e8eef8', 4) + R(0, 36, 30, 28, '#5f9ff0') + R(70, 36, 30, 28, '#5f9ff0')), 'spin', 14]] }, many(2, G('rotate(35 50 50)', L('M0 50H86', '#ffffff70', 4) + C(90, 50, 7, '#fff')), 'shoot', [16, 24], [6, 10], [4, 60], [60, 92])] },
  photos: { skies: [['#d8785c', '#ffd8a8'], ['#4f7fc0', '#d0e8f8'], ['#6a5a98', '#f0c0d0']], line: [L('M0 14Q50 38 100 14', '#fff8ea', 2), 42, 50], things: [
    ...[['#7fd0f5', '#5cb870'], ['#ffb27a', '#c8604c'], ['#8f8fe8', '#40508f'], ['#a8e0c0', '#3f9f8a'], ['#ffd27a', '#e08a3c']].map(([a, b], i) => ({ ...put(10 + i * 20, 45 - Math.sin((i / 4) * Math.PI) * 6, 36, /** @type {Layer} */ ([R(10, 10, 80, 88, '#fffdf8', 3) + R(17, 17, 66, 60, a) + P('M17 77V60L38 40L56 60L66 50L83 66V77Z', b) + C(68, 32, 7, '#fff6c0') + R(45, 0, 10, 20, '#c98b4c', 2), 'swing', 3 + (i % 3) * 0.6, '50% 6%'])), delay: -i * 0.7 })),
    { x: 82, y: 30, size: 40, layers: [[P('M6 34Q6 28 12 28H30L36 18H64L70 28H88Q94 28 94 34V84H6Z', '#2f3a54') + C(50, 56, 21, '#cbd7e8') + C(50, 56, 16, '#1f2940') + C(44, 50, 5, '#9fd8ff') + R(76, 36, 10, 7, '#ffd65c', 2)]], hero: true }, { x: 82, y: 32, size: 90, layers: [[spark, 'flash', 6]] }] },
  tv: { skies: [['#2a1f5c', '#a04f98'], ['#123f58', '#3fa0a0'], ['#4a1f2f', '#e07050']], floor: boards('#5a3b30', '#472c23'), things: [
    many(5, popcorn, 'hop', [9, 14], [1.8, 3.4], [6, 38], [34, 44]), put(20, 32, 36, [P('M16 30H84L74 98H26Z', '#ff5f5f') + L('M34 32L38 96M50 32V96M66 32L62 96', '#fff', 8) + G('translate(10 8) scale(.36)', popcorn) + G('translate(32 0) scale(.4)', popcorn) + G('translate(54 8) scale(.36)', popcorn)]),
    hero(68, [L('M34 2L50 22L70 0', '#b9c4d6', 4) + R(4, 20, 92, 66, '#c98a50', 10) + R(11, 27, 64, 52, '#10182c', 8) + C(85, 40, 5, '#fff0d0') + C(85, 55, 5, '#fff0d0') + L('M80 68H90M80 74H90', '#8a5a2c', 3) + L('M22 86L16 98M78 86L84 98', '#8a5a2c', 6)], [each(6, (i) => R(14 + i * 9.7, 30, 9.7, 46, ['#ff6b6b', '#ffb84d', '#ffe45c', '#63d08a', '#58b7ff', '#a98bff'][i])), 'channel', 9], [R(14, 30, 58, 46, '#5fc0f0') + P('M14 76V62L32 46L46 62L56 54L72 66V76Z', '#4fa868') + C(60, 40, 6, '#fff3a0'), 'channel2', 9], [P('M20 32H40L26 74H18Z', '#ffffff30')])] },
  radio: { skies: [['#1f6078', '#7fd0b8'], ['#7a3f2a', '#ffb870'], ['#4a2f78', '#e08fd0']], floor: boards('#8a5c3c', '#6f472c'), things: [many(6, note, 'rise', [9, 15], [5, 9], [4, 98], [40, 50]),
    many(3, L('M20 20Q60 50 20 80M46 8Q100 50 46 92', '#ffffff80', 7), 'glow', [14, 20], [1.2, 2.4], [8, 40], [50, 76]),
    hero(68, [L('M72 34L92 2', '#dfe6f0', 3) + R(6, 32, 88, 62, '#e8604f', 12) + R(12, 38, 76, 50, '#ffefd8', 8) + R(56, 44, 27, 13, '#39465e', 3) + C(63, 72, 6, '#e8604f') + C(78, 72, 6, '#e8604f') + L('M22 32V22H70V32', '#a83e32', 5)], [C(34, 63, 18, '#39465e') + `<circle cx="34" cy="63" r="12" fill="none" stroke="#8fa3c0" stroke-width="3"/>` + C(34, 63, 5, '#8fa3c0'), 'pulse', 0.6, '34% 63%'], [L('M62 47V54', '#ff6b5e', 2.5), 'tune', 6])] },
  store: { skies: [['#3fa0d8', '#ffe0b0'], ['#8a5ad0', '#ffc0d8'], ['#2f9f88', '#e8f0b0']], floor: flat('#b8a894', '#d8ccb8'), things: [clouds,
    many(5, ['#ff6b6b', '#ffb84d', '#58b7ff', '#63d08a', '#a98bff'].map((c, i) => R(10, 10, 80, 80, c, 22) + G('translate(26 26) scale(.48)', [star, heart('#fff'), note, spark, P('M20 10L90 50L20 90Z', '#fff')][i])), 'rise', [11, 16], [8, 13], [3, 44], [20, 40]),
    { x: 72, y: 32, size: 72, layers: [[R(8, 40, 84, 60, '#fff3e0') + R(16, 54, 40, 30, '#a8dff5', 2) + R(64, 54, 20, 46, '#8a5236', 2) + C(80, 78, 2, '#ffd65c') + R(12, 8, 76, 16, '#39465e', 5) + `<text x="50" y="20.5" font-size="12" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#ffe08a">STORE</text>`], [each(6, (i) => P(`M${6 + i * 14.7} 28H${20.7 + i * 14.7}V46Q${13.3 + i * 14.7} 56 ${6 + i * 14.7} 46Z`, i % 2 ? '#fff' : '#ff6b6b')), 'awning', 3, '50% 28%'], [G('translate(24 60) scale(.24)', P('M10 30H90L82 98H18Z', '#ffb84d') + L('M32 36V20Q32 4 50 4Q68 4 68 20V36', '#c97a1a', 7)), 'hop', 3.6, '36% 84%']], hero: true }] },
  search: { skies: [['#23307a', '#6f8ff0'], ['#5a2a78', '#e090c0'], ['#0f5560', '#6fd0b0']], back: C(16, 18, 3, '#ffffff1a') + C(66, 34, 3, '#ffffff1a') + C(36, 70, 3, '#ffffff1a') + C(86, 84, 3, '#ffffff1a'), things: [
    many(9, [apple, note, star, heart('#ff8fa8'), box, bulb, coin, tick, flower('#ff9fc6')], 'bob', [13, 20], [3, 6], [4, 96], [38, 80]),
    { x: 64, y: 34, size: 66, layers: [[C(40, 40, 32, '#dff4ff40') + `<circle cx="40" cy="40" r="32" fill="none" stroke="#f2f6fc" stroke-width="8"/>` + L('M22 36Q26 22 40 20', '#ffffffc0', 5) + L('M66 66L90 90', '#ff9f5c', 13), 'hunt', 9]], hero: true }] },
  frame: { skies: [['#7a4f5f', '#c08a88'], ['#3f5f70', '#8fb0b0'], ['#5a5078', '#a898c0']], floor: boards('#7a5440', '#624130'), things: [
    ...[[18, 56, 40, '#7fd0f5', '#5cb870'], [48, 62, 30, '#ffb27a', '#c8604c'], [82, 54, 46, '#8f9fe8', '#40608f']].map(([x, y, s, a, b], i) => ({ ...put(Number(x), Number(y), Number(s), /** @type {Layer} */ ([L('M20 14L50 -4L80 14', '#ffffff80', 2) + R(4, 12, 92, 80, '#e0b050', 4) + R(12, 20, 76, 64, String(a)) + P('M12 84V64L36 42L56 64L68 54L88 70V84Z', String(b)) + C(70, 36, 8, '#fff6c0'), 'swing', 4 + i, '50% 0'])), delay: -i, hero: i === 2 })), many(3, spark, 'glow', [7, 12], [2, 4], [6, 96], [50, 90])] },
};

/** Until it knows where it is, and has a sky of its own. */
SCENES.weather = SCENES['weather-page'];

// ---- the family's apps ----
const pad = (/** @type {string} */ c) => P('M26 30H74Q92 30 96 62Q98 84 84 82Q74 80 68 66H32Q26 80 16 82Q2 84 4 62Q8 30 26 30', c) + L('M22 50H38M30 42V58', '#26304a', 6) + C(68, 44, 5, '#ff6b6b') + C(78, 53, 5, '#58d08a') + C(58, 53, 5, '#58b7ff') + C(68, 61, 5, '#ffd65c');
const screen = (/** @type {string} */ c) => R(4, 12, 92, 62, '#1c2438', 7) + R(10, 18, 80, 50, c, 3) + R(40, 74, 20, 12, '#8fa0ba') + R(26, 86, 48, 7, '#8fa0ba', 3);
const play = P('M36 26L74 50L36 74Z', '#fff');
const handheld = (/** @type {string} */ c) => R(2, 28, 96, 46, c, 20) + R(26, 34, 48, 34, '#10182c', 3) + L('M9 51H21M15 45V57', '#ffffffc0', 4) + C(82, 46, 4, '#ffffffc0') + C(89, 54, 4, '#ffffffc0');
const invader = (/** @type {string} */ c) => each(2, (i) => G(i ? 'translate(100 0) scale(-1 1)' : '', P('M50 20H34V30H22V40H12V62H22V52H30V62H38V72H28V80H42V62H50V50H40V40H50Z', c)));
const spaceship = P('M50 4Q74 30 68 70H32Q26 30 50 4', '#f2f6fc') + C(50, 38, 10, '#58b7ff') + P('M32 50L14 80L34 74ZM68 50L86 80L66 74Z', '#ff6b6b') + P('M40 72H60L50 98Z', '#ffb23d');
const fir = P('M50 4L76 42H64L86 74H58V98H42V74H14L36 42H24Z', '#12343c');
const wolf = (/** @type {string} */ c) => P('M18 100Q18 66 40 58L46 34L38 12L54 24L62 4L68 28L88 42L70 50Q74 80 84 100Z', c);
const block = (/** @type {string} */ c, /** @type {string} */ t) => R(6, 6, 88, 88, c, 10) + R(16, 16, 68, 68, '#ffffff38', 6) + `<text x="50" y="74" font-size="64" font-family="sans-serif" font-weight="800" text-anchor="middle" fill="#fff">${t}</text>`;
const vinyl = C(50, 50, 46, '#141a2a') + each(3, (i) => `<circle cx="50" cy="50" r="${38 - i * 7}" fill="none" stroke="#39435c" stroke-width="2"/>`) + C(50, 50, 15, '#ffb84d') + C(50, 50, 4, '#141a2a') + P('M50 50L30 10A46 46 0 0 1 50 4Z', '#ffffff22');
const eq = many(12, R(34, 0, 32, 100, '#ffffff58', 12), 'bars', [18, 40], [0.7, 1.7], [2, 98], [34, 34]);
const notes = many(5, note, 'rise', [9, 14], [5, 9], [4, 98], [34, 46]);
const space = many(12, dot, 'glow', [2, 5], [2, 5], [2, 98], [30, 96]);
const pixels = many(5, ['#8be28e', '#ff8fb0', '#ffd65c'].map(invader), 'march', [13, 19], [4, 7], [30, 96], [48, 82]);
const curtains = [put(6, 0, 100, [P('M0 0H60Q52 50 60 100H0Z', '#ffffff24') + L('M20 0Q14 50 20 100M40 0Q34 50 40 100', '#00000030', 4), 'slide', 7]), put(99, 0, 100, [P('M40 0H100V100H40Q48 50 40 0', '#ffffff24') + L('M60 0Q66 50 60 100M80 0Q86 50 80 100', '#00000030', 4), 'slide', 8])];
const corn = many(6, popcorn, 'rise', [9, 13], [5, 9], [36, 98], [0, 12]);

/** What each app has in the middle, and going past. @type {Record<string, (Thing | Scatter)[]>} */
const APPS = {
  firefox: [space, hero(60, [C(50, 50, 42, '#6a4fe0') + C(38, 38, 20, '#8f78ff')], [P('M50 4Q96 8 94 54Q88 96 48 96Q8 92 6 52Q10 30 24 22Q22 36 34 36Q58 34 64 52Q58 72 40 66Q52 82 70 70Q90 48 50 4', '#ff9a3d'), 'spin', 16])],
  netflix: [...curtains, corn, hero(60, [C(28, 26, 22, '#d5deea') + C(28, 26, 6, '#39435c') + C(28, 12, 5, '#39435c') + C(40, 33, 5, '#39435c') + C(16, 33, 5, '#39435c'), 'spin', 4, '28% 26%'], [C(66, 30, 18, '#d5deea') + C(66, 30, 5, '#39435c') + C(66, 19, 4, '#39435c') + C(76, 36, 4, '#39435c') + C(56, 36, 4, '#39435c'), 'spin', 3, '66% 30%'], [R(16, 46, 62, 36, '#39435c', 6) + P('M78 56L94 48V80L78 72Z', '#8fa0ba') + L('M40 82L28 98M54 82L66 98', '#8fa0ba', 5)])],
  youtube: [many(4, [heart('#fff'), star, tick], 'rise', [9, 13], [6, 10], [30, 98], [0, 20]), hero(58, [ring, 'ripple', 3], [R(2, 18, 96, 64, '#ff3b3b', 18) + play, 'pulse', 1.8])],
  'youtube-music': [eq, notes, hero(62, [C(50, 50, 42, '#ff4a4a') + `<circle cx="50" cy="50" r="30" fill="none" stroke="#fff" stroke-width="4"/>` + play], [P('M4 50A46 46 0 0 1 96 50', 'none') + L('M8 54Q8 6 50 6Q92 6 92 54', '#f2f6fc', 7) + R(0, 48, 16, 30, '#39435c', 7) + R(84, 48, 16, 30, '#39435c', 7), 'nod', 1.2])],
  iplayer: [space, { x: 70, y: 64, size: 60, layers: [[L('M20 80Q50 40 80 80M6 64Q50 4 94 64', '#ffffffb0', 5), 'glow', 1.6]] }, hero(60, [screen('#ff7fb8') + G('translate(24 14) scale(.52)', play), 'bob', 3])],
  disneyplus: [space, many(3, works, 'burst', [34, 50], [4, 7], [20, 96], [52, 72]), { x: 70, y: 34, size: 62, layers: [[R(18, 50, 64, 50, '#cfdcff') + R(10, 40, 16, 60, '#e8efff') + R(74, 40, 16, 60, '#e8efff') + R(38, 26, 24, 74, '#f5f8ff') + P('M6 42L18 14L30 42ZM70 42L82 14L94 42ZM33 28L50 -4L67 28Z', '#5f7ff0') + P('M42 100V78Q50 66 58 78V100Z', '#4a5fc0')], [R(47, 38, 6, 10, '#ffe08a', 3) + R(15, 52, 6, 9, '#ffe08a', 3) + R(79, 52, 6, 9, '#ffe08a', 3), 'glow', 2]], hero: true }],
  primevideo: [...curtains, corn, hero(58, [P('M12 28H88L76 98H24Z', '#fff') + L('M30 30L36 96M50 30V96M70 30L64 96', '#3fa8ff', 9)], [G('translate(8 4) scale(.4)', popcorn) + G('translate(32 -4) scale(.42)', popcorn) + G('translate(54 4) scale(.4)', popcorn), 'hop', 2, '50% 30%'])],
  freetube: [corn, hero(60, [R(8, 40, 84, 54, '#2b344c', 6) + L('M20 60H60M20 76H48', '#ffffff90', 5) + G('translate(56 50) scale(.4)', play)], [G('rotate(-4 10 38)', R(8, 22, 84, 17, '#f2f6fc', 3) + each(4, (i) => P(`M${14 + i * 21} 22H${25 + i * 21}L${17 + i * 21} 39H${6 + i * 21}Z`, '#2b344c'))), 'clap', 3, '10% 38%'])],
  spotify: [eq, notes, hero(66, [vinyl, 'spin', 4], [L('M96 4L88 34L68 50', '#e8eef8', 5) + C(96, 6, 6, '#e8eef8'), 'nod', 3, '96% 6%'])],
  'spotify-desktop': [eq, notes, hero(58, [R(18, 2, 64, 96, '#26304a', 9) + C(50, 26, 13, '#8fa0ba') + C(50, 26, 6, '#26304a')], [C(50, 68, 23, '#8fa0ba') + C(50, 68, 17, '#39465e') + C(50, 68, 7, '#8fa0ba'), 'pulse', 0.6, '50% 68%'])],
  discord: [many(5, [speech('#ffffff60'), speech('#8be2a0'), speech('#ffb8d0')], 'rise', [14, 22], [7, 12], [4, 98], [0, 24]), hero(60, [pad('#e8ecff'), 'tilt', 2.4])],
  claude: [space, many(4, spark, 'glow', [8, 14], [1.6, 3.4], [30, 98], [46, 88]), hero(64, [each(12, (i) => G(`rotate(${i * 30} 50 50)`, R(46, 4, 8, 38, i % 2 ? '#ffd9c0' : '#fff3e8', 4))), 'spin', 24], [C(50, 50, 13, '#fff'), 'pulse', 2])],
  chatgpt: [space, many(3, speech('#ffffff50'), 'rise', [14, 20], [8, 12], [4, 98], [0, 24]), hero(60, [L('M50 16V6', '#e8f5f0', 5) + C(50, 5, 5, '#ffd65c') + R(14, 18, 72, 54, '#f0faf6', 16) + R(22, 28, 56, 32, '#12443a', 10) + R(28, 76, 44, 22, '#d5ebe3', 8) + R(4, 36, 10, 20, '#d5ebe3', 4) + R(86, 36, 10, 20, '#d5ebe3', 4), 'bob', 3], [C(38, 43, 6, '#7ff0c8') + C(62, 43, 6, '#7ff0c8'), 'blinkbob', 3, '50% 43%'])],
  brave: [clouds, many(4, L('M4 50Q28 20 52 50T100 50', '#ffffff80', 7), 'slide', [30, 50], [3, 6], [4, 96], [22, 40]), hero(62, [P('M50 6V66H16Q30 40 50 6', '#fff') + P('M54 16Q76 36 80 66H54Z', '#ffd9c8') + P('M8 72H92Q84 94 70 94H30Q16 94 8 72', '#8a3a1c'), 'tilt', 3, '50% 100%'])],
  chromium: [space, hero(58, [C(50, 50, 32, '#ffd27a') + P('M20 40Q50 52 80 40Q82 48 82 52Q50 64 18 52Z', '#e8a04d')], [`<ellipse cx="50" cy="50" rx="48" ry="13" fill="none" stroke="#e8f0ff" stroke-width="5" transform="rotate(-18 50 50)"/>`, 'tilt', 5])],
  chrome: [space, many(5, R(46, 0, 8, 100, '#ffffff70', 4), 'fall', [10, 18], [0.8, 1.6], [4, 98], [0, 20]), hero(62, [spaceship, 'nudge', 0.5])],
  librewolf: [space, put(84, 48, 60, [C(50, 50, 40, '#f5f3dc') + C(38, 40, 7, '#e0dcb8') + C(60, 62, 9, '#e0dcb8'), 'bob', 9]), many(5, fir, 'sway', [30, 46], [4, 7], [3, 98], [26, 32]), { x: 66, y: 32, size: 48, layers: [[wolf('#0c2030'), 'nod', 5, '50% 100%']], hero: true }],
  tuxpaint: [many(5, ['#ff7f9c', '#6fd3ff', '#ffd65c', '#b79bff'].map((c) => P('M50 14Q70 6 74 26Q96 32 84 52Q92 74 68 76Q56 94 42 80Q16 84 20 60Q4 44 24 34Q30 10 50 14', c)), 'splat', [20, 32], [6, 11], [6, 98], [34, 84]),
    hero(62, [E(50, 54, 32, 42, '#1f2940') + E(50, 62, 22, 32, '#fff') + E(38, 96, 14, 5, '#ffa53d') + E(62, 96, 14, 5, '#ffa53d') + C(41, 30, 7, '#fff') + C(59, 30, 7, '#fff') + C(43, 31, 3, '#111') + C(57, 31, 3, '#111') + P('M40 40H60L50 50Z', '#ffa53d'), 'tilt', 2, '50% 100%'], [G('rotate(-20 84 60)', R(81, 34, 6, 50, '#c98b4c', 3) + P('M78 34H90L84 14Z', '#ff6b81')), 'wave', 1.6, '80% 80%'])],
  gcompris: [clouds, many(3, balloons, 'rise', [16, 24], [10, 16], [30, 98], [0, 10]), put(56, 34, 32, [block('#ff6b6b', 'A')]), put(86, 34, 32, [block('#58b7ff', 'B')]), { x: 71, y: 60, size: 32, layers: [[block('#63d08a', 'C'), 'hop', 3, '50% 100%']], hero: true }],
  steamlink: [pixels, put(74, 38, 58, [screen('#3f78c0')], [G('translate(26 18) scale(.46)', invader('#8be28e')), 'slide', 2]), { x: 50, y: 32, size: 36, layers: [[pad('#e8eef8'), 'tilt', 1.8]], hero: true }],
  moonlight: [space, put(74, 40, 70, [`<mask id="m"><rect width="100" height="100" fill="#fff"/><circle cx="66" cy="38" r="36" fill="#000"/></mask><circle cx="50" cy="50" r="44" fill="#fff2c4" mask="url(#m)"/>`, 'tilt', 7]), { x: 72, y: 44, size: 38, layers: [[pad('#dfe7ff'), 'bob', 3]], hero: true }],
  steam: [many(5, puff, 'rise', [16, 28], [5, 9], [30, 98], [20, 40]), put(56, 52, 46, [gear('#8fa8c8'), 'back', 9]), { x: 80, y: 38, size: 60, layers: [[gear('#c8d8ec'), 'spin', 12]], hero: true }],
  retroarch: [pixels, hero(68, [P('M20 4H80L86 40L80 98H20L14 40Z', '#7a4fd0') + R(26, 20, 48, 30, '#10182c', 4) + P('M18 56H82L86 66H14Z', '#5a36a8') + R(24, 6, 52, 10, '#ffd65c', 3) + C(62, 60, 3, '#ff6b6b') + C(70, 60, 3, '#58d08a') + R(38, 76, 24, 12, '#3a2478', 3)], [G('translate(36 22) scale(.26)', invader('#8be28e')), 'slide', 1.6], [L('M36 62V52', '#e8eef8', 3) + C(36, 50, 4, '#ff6b6b'), 'tilt', 1, '36% 62%'])],
  dolphin: [clouds, many(5, L('M4 50Q28 20 52 50T100 50', '#ffffffa0', 7), 'slide', [28, 44], [3, 6], [2, 98], [22, 38]), hero(64, [P('M6 66Q22 22 62 26L70 8L78 32Q94 42 98 56Q82 52 74 58Q54 56 34 66L30 84L22 72L4 80Z', '#6fc0f0') + P('M34 66Q54 56 74 58Q60 70 34 66', '#e8f7ff') + C(82, 44, 2.6, '#12304a'), 'leap', 4, '50% 130%'])],
  ppsspp: [pixels, hero(66, [handheld('#26304a'), 'bob', 3], [G('translate(38 38) scale(.25)', invader('#6fd3ff')), 'bob', 3])],
  mgba: [pixels, hero(66, [handheld('#8f6be0'), 'tilt', 3], [G('translate(38 38) scale(.25)', star), 'tilt', 3])],
  remmina: [space, { x: 84, y: 40, size: 42, layers: [[screen('#7fd8a8')]] }, { x: 48, y: 44, size: 38, layers: [[screen('#6fb8ff'), 'bob', 4]], hero: true }, many(5, dot, 'whoosh', [4, 6], [2, 3.6], [0, 0], [50, 66])],
};
/** For apps that aren't in the list, by what they're for. @type {Record<string, string>} */
const LIKE = { Watch: 'youtube', Listen: 'spotify', Talk: 'discord', Ask: 'claude', Browse: 'chromium', Kids: 'gcompris', Play: 'retroarch', Connect: 'remmina' };

/** An app's own picture, in its own colour. @param {string} id @param {string} colour @param {string} category @returns {Scene} */
export function appScene(id, colour, category) {
  const dark = (/** @type {number} */ much, /** @type {string} */ to) => `color-mix(in srgb, ${colour} ${much}%, ${to})`;
  return { skies: [[dark(38, '#070b26'), dark(80, '#26346a')], [dark(80, '#1a2350'), dark(40, '#070b26')], [dark(50, '#120a34'), dark(75, '#4a5a98')]],
    floor: P('M0 100V34Q50 12 100 34V100Z', '#00000038'), things: APPS[id] || APPS[LIKE[category]] || [space, hero(58, [spaceship, 'bob', 3])] };
}
