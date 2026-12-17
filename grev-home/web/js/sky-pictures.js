// @ts-check
// Pictures for the sky (sky.js), each drawn from a number: the same number always gives the same picture, so tiles that
// share a sky match, and another number gives one that has never been seen before.

/** Random numbers from 0 to 1, the same ones each time for the same seed. @param {number} seed */
export function dice(seed) {
  let a = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** @param {number} w @param {number} high @param {string} inside */
export const picture = (w, high, inside) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${high}" width="${w}" height="${high}">${inside}</svg>`)}")`;

/** The last few pictures, so that tiles with the same one share it. @type {Map<string, string>} */
const made = new Map();
/** @param {string} key @param {() => string} make */
export function once(key, make) {
  let found = made.get(key);
  if (!found) {
    found = make();
    if (made.size > 24) made.delete([...made.keys()][0]);
    made.set(key, found);
  }
  return found;
}

/** Real star patterns: where each star is (0 to 1), and which are joined. @type {[[number, number][], [number, number][]][]} */
const PATTERNS = [
  [[[0, 0.3], [0.2, 0.16], [0.38, 0.24], [0.55, 0.36], [0.6, 0.66], [0.92, 0.72], [0.98, 0.4]], [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3]]], // the Plough
  [[[0.2, 0.05], [0.72, 0.1], [0.4, 0.46], [0.5, 0.5], [0.6, 0.54], [0.26, 0.95], [0.82, 0.9], [0.46, 0]], [[0, 2], [1, 4], [2, 3], [3, 4], [2, 5], [4, 6], [0, 7], [7, 1]]], // Orion
  [[[0, 0.2], [0.24, 0.62], [0.5, 0.34], [0.74, 0.72], [1, 0.16]], [[0, 1], [1, 2], [2, 3], [3, 4]]], // Cassiopeia
  [[[0.5, 0], [0.5, 0.36], [0.5, 0.66], [0.5, 1], [0.1, 0.5], [0.9, 0.24]], [[0, 1], [1, 2], [2, 3], [4, 1], [1, 5]]], // Cygnus
  [[[0.05, 0.7], [0.3, 0.5], [0.72, 0.5], [1, 0.78], [0.74, 0.86], [0.66, 0.26], [0.82, 0.04], [0.98, 0.1]], [[0, 1], [1, 2], [2, 4], [4, 0], [0, 3], [2, 5], [5, 6], [6, 7]]], // Leo
];
const TINTS = ['#fff', '#fff', '#fff', '#dbe7ff', '#c8dbff', '#fff0d6', '#ffdcc4'];
const WIDE = 1900;
const HIGH = 1000;
/** A whole sky of stars: thick in some places and thin in others, mostly faint, with a few bright ones. @param {number} seed @param {string} kind '', few, lots, band or shapes */
export const stars = (seed, kind) => once(`stars ${seed} ${kind}`, () => {
  const roll = dice(seed);
  const at = (/** @type {number} */ n) => n.toFixed(1);
  /** @param {number} x @param {number} y @param {number} r @param {number} bright */
  const star = (x, y, r, bright) => `<circle cx="${at(x)}" cy="${at(y)}" r="${r.toFixed(2)}" fill="${TINTS[Math.floor(roll() * TINTS.length)]}" opacity="${bright.toFixed(2)}"/>${
    r > 1.5 ? `<circle cx="${at(x)}" cy="${at(y)}" r="${at(r * 2.7)}" fill="#cfe0ff" opacity=".1"/>` : ''}`;
  const groups = Array.from({ length: 11 }, () => [roll() * WIDE, roll() * HIGH, 90 + roll() * 260]);
  let out = '';
  for (let i = kind === 'few' ? 130 : kind === 'lots' ? 900 : 430; i; i--) {
    let [x, y] = [roll() * WIDE, roll() * HIGH];
    // Some gather together, and the rest fall anywhere.
    if (roll() < 0.4) {
      const [gx, gy, size] = groups[Math.floor(roll() * groups.length)];
      const [turn, far] = [roll() * Math.PI * 2, size * roll() ** 1.6];
      [x, y] = [gx + Math.cos(turn) * far, gy + Math.sin(turn) * far];
    }
    out += star(x, y, 0.65 + roll() ** 6 * 1.9, 0.3 + roll() * 0.7);
  }
  // The Milky Way, on some nights.
  if (kind === 'band' || (!kind && roll() < 0.35)) {
    const [from, slope, wide] = [HIGH * (0.1 + roll() * 0.5), (roll() - 0.5) * 0.7, 50 + roll() * 50];
    const on = (/** @type {number} */ x) => from + slope * x + Math.sin(x / 260) * 26;
    const strong = kind ? 1 : 0.6;
    const glow = Array.from({ length: 18 }, (_, i) => {
      const x = i * 112 + roll() * 60;
      return `<ellipse cx="${at(x)}" cy="${at(on(x) + (roll() - 0.5) * wide)}" rx="${at(120 + roll() * 130)}" ry="${at(wide * (0.5 + roll() * 0.8))}" fill="url(#g)" opacity="${(strong * (0.4 + roll() * 0.6)).toFixed(2)}"/>`;
    }).join('');
    out = `<defs><radialGradient id="g"><stop offset="0" stop-color="#b9c8ff" stop-opacity=".2"/><stop offset="1" stop-color="#b9c8ff" stop-opacity="0"/></radialGradient></defs>${glow}${out}`;
    for (let i = 520 * strong; i > 0; i--) {
      const x = roll() * WIDE;
      out += star(x, on(x) + (roll() + roll() + roll() - 1.5) * wide * 1.5, 0.3 + roll() ** 5 * 0.8, 0.2 + roll() * 0.6);
    }
  }
  if (kind !== 'few') {
    const first = Math.floor(roll() * PATTERNS.length);
    const drawn = kind === 'shapes';
    for (let i = 0; i < (drawn ? 9 : 2); i++) {
      const [points, lines] = PATTERNS[(first + i) % PATTERNS.length];
      const [size, turn] = [110 + roll() * 70, (roll() - 0.5) * 1.2];
      const x0 = drawn ? 30 + (i % 5) * 370 + (i > 4 ? 190 : 0) + roll() * 60 : 60 + roll() * (WIDE - 300);
      const y0 = drawn ? (i > 4 ? 560 : 40) + roll() * 120 : roll() * (HIGH - 200);
      const put = points.map(([x, y]) => [x0 + (x * Math.cos(turn) - y * Math.sin(turn)) * size + size / 2, y0 + (x * Math.sin(turn) + y * Math.cos(turn)) * size + size / 3]);
      if (drawn) out += lines.map(([a, b]) => `<path d="M${at(put[a][0])} ${at(put[a][1])}L${at(put[b][0])} ${at(put[b][1])}" stroke="#a9c4ff" stroke-opacity=".42" stroke-width="1.2"/>`).join('');
      out += put.map(([x, y]) => star(x, y, 1.3 + roll() * 0.9, 0.95)).join('');
    }
  }
  return picture(WIDE, HIGH, out);
});

/** A cloud that's different each time: puffs along a flat bottom. @param {() => number} roll @param {string} colour @param {string} under its underside */
export function cloud(roll, colour, under) {
  const puffs = 4 + Math.floor(roll() * 5);
  const shape = Array.from({ length: puffs }, (_, i) => {
    const along = (i + 0.5) / puffs;
    const r = 13 + Math.sin(along * Math.PI) * (14 + roll() * 14) + roll() * 5;
    return `<circle cx="${(30 + along * 180 + (roll() - 0.5) * 12).toFixed(1)}" cy="${(90 - r * (0.55 + roll() * 0.35)).toFixed(1)}" r="${r.toFixed(1)}"/>`;
  }).join('');
  return picture(240, 100, `<defs><linearGradient id="c" x1="0" y1="20" x2="0" y2="96" gradientUnits="userSpaceOnUse"><stop offset=".3" stop-color="${colour}"/><stop offset="1" stop-color="${under}"/></linearGradient><clipPath id="b"><path d="M0 0h240v92H0z"/></clipPath></defs><g fill="url(#c)" clip-path="url(#b)"><rect x="22" y="68" width="196" height="24" rx="12"/>${shape}</g>`);
}

/** How big a patch of rain or snow is before it carries on into the next. app.css moves it by this much. */
const FALL = 520;
/** Draws something that also comes back in at the other side, so that the patches join up. @param {number} x @param {number} y @param {(x: number, y: number) => string} draw */
const joined = (x, y, draw) => [[0, 0], [x > FALL / 2 ? -FALL : FALL, 0], [0, y > FALL / 2 ? -FALL : FALL]].map(([by, down]) => draw(x + by, y + down)).join('');
/** @param {() => number} roll @param {number} drops @param {number} slant how far each drop leans, for its length @param {number} near how close it is, from 0 to 1 */
export const rain = (roll, drops, slant, near) => picture(FALL, FALL, `<g stroke="#cfe4ff" stroke-linecap="round">${Array.from({ length: drops }, () => {
  const long = (9 + roll() * 15) * (0.6 + near * 0.7);
  const [thick, seen] = [(0.8 + roll() * 1.1) * (0.6 + near * 0.6), 0.25 + roll() * 0.45];
  return joined(roll() * FALL, roll() * FALL, (x, y) => `<path d="M${x.toFixed(1)} ${y.toFixed(1)}l${(-slant * long).toFixed(1)} ${long.toFixed(1)}" stroke-width="${thick.toFixed(1)}" stroke-opacity="${seen.toFixed(2)}"/>`);
}).join('')}</g>`);
/** @param {() => number} roll @param {number} flakes @param {number} near */
export const snow = (roll, flakes, near) => picture(FALL, FALL, `<g fill="#fff">${Array.from({ length: flakes }, () => {
  const [r, seen] = [(0.9 + roll() ** 2 * 3.4) * (0.5 + near * 0.7), 0.45 + roll() * 0.5];
  return joined(roll() * FALL, roll() * FALL, (x, y) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" opacity="${seen.toFixed(2)}"/>`);
}).join('')}</g>`);
/** Banks of fog, for a background. @param {() => number} roll */
export const fog = (roll) => Array.from({ length: 9 }, () => {
  const [w, high, x, y, seen] = [18 + roll() * 26, 9 + roll() * 16, roll() * 100, 12 + roll() * 84, 0.22 + roll() * 0.28].map((n) => n.toFixed(2));
  return `radial-gradient(ellipse ${w}% ${high}% at ${x}% ${y}%, rgba(225, 232, 242, ${seen}), transparent)`;
}).join(', ');

/** How far the moon is through its month: 0 is new, 0.5 is full. @param {number} time */
export const moonPhase = (time) => (((time - Date.UTC(2000, 0, 6, 18, 14)) / 86400000 / 29.530588) % 1 + 1) % 1;
/** The moon, as much of it lit as there is. @param {number} phase */
export function moon(phase) {
  const step = Math.round(phase * 30) / 30;
  return once(`moon ${step}`, () => {
    const edge = Math.min(0.78, Math.cos(step * Math.PI * 2)) * 32; // even a new moon has a sliver, or there'd be nothing to see
    const lit = `M34 2A32 32 0 0 1 34 66A${Math.abs(edge).toFixed(1)} 32 0 0 ${edge > 0 ? 0 : 1} 34 2`;
    return picture(68, 68, `<defs><clipPath id="l"><path d="${lit}"/></clipPath></defs><circle cx="34" cy="34" r="32" fill="#8d9cc9" opacity=".2"/><g${step > 0.5 ? ' transform="translate(68 0) scale(-1 1)"' : ''}><g clip-path="url(#l)"><circle cx="34" cy="34" r="32" fill="#f1f4fb"/><g fill="#cdd6ea"><circle cx="43" cy="42" r="8"/><circle cx="26" cy="25" r="6.5"/><circle cx="46" cy="20" r="4"/><circle cx="30" cy="50" r="5"/><circle cx="54" cy="31" r="3"/><circle cx="15" cy="38" r="4"/></g></g></g>`);
  });
}
