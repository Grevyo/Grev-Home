// @ts-check
// Reads shop barcodes (EAN-13, UPC-A, EAN-8) too small or blurred for zbar, as the Surface's front camera sees them: lines
// two dots wide, run together. It finds where the picture is striped, averages along the lines (which loses the grain),
// then asks which number, blurred the same way, looks most like that. The check digit and the runner-up guard against guesses.

/** @typedef {{ data: Float32Array, w: number, h: number }} Grey */
/** @typedef {{ code: string, fit: number, clear: number, line: number }} Read fit: how like that number (1 is exactly); clear: how much worse the next best is; line: dots per thinnest line */

const A = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const C = A.map((a) => [...a].map((c) => (c === '1' ? '0' : '1')).join(''));
const B = C.map((c) => [...c].reverse().join(''));
const PARITY = ['000000', '001011', '001101', '001110', '010011', '011001', '011100', '010101', '010110', '011010'];
/** Samples per thinnest line. */
const S = 4;
const BLURS = [0.4, 0.7, 1.0];
const SPAN = 9 * S;

/** @param {number[] | Float64Array} x @param {number} sigma in thinnest lines */
function blur(x, sigma) {
  const r = Math.ceil(3 * sigma * S);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / (sigma * S)) ** 2));
  const sum = k.reduce((a, b) => a + b, 0);
  return Float64Array.from(x, (_, i) => {
    let v = 0;
    for (let j = -r; j <= r; j++) v += k[j + r] * x[Math.max(0, Math.min(x.length - 1, i + j))];
    return v / sum;
  });
}

/** Lines as samples: x is one that could be either. @param {string} bits */
const samples = (bits) => [...bits].flatMap((c) => Array(S).fill(c === 'x' ? 0.5 : Number(c)));

/** What each digit looks like, blurred, with the line either side of it. @param {string} before @param {string[]} digits @param {string} after @param {number} sigma */
const looks = (before, digits, after, sigma) => digits.map((d) => {
  const z = blur(samples(before + d + after), sigma).slice((before.length - 1) * S, (before.length + 8) * S);
  const mean = z.reduce((a, b) => a + b, 0) / z.length;
  const size = Math.sqrt(z.reduce((a, b) => a + (b - mean) ** 2, 0));
  return z.map((v) => (v - mean) / size);
});
const LOOKS = BLURS.map((s) => ({ a: looks('xx01', A, '0xx', s), b: looks('xx01', B, '0xx', s), c: looks('xx10', C, '1xx', s) }));

/** The same, with half the samples and all in one row, to look quickly with. @param {Float64Array[]} list */
const rough = (list) => Float64Array.from(list.flatMap((t) => {
  const pairs = Array.from({ length: SPAN / 2 }, (_, j) => t[2 * j] + t[2 * j + 1]);
  const size = Math.hypot(...pairs);
  return pairs.map((v) => v / size);
}));
const LEFT = rough([...LOOKS[1].a, ...LOOKS[1].b]);
const RIGHT = rough(LOOKS[1].c);

/** The two sizes of shop barcode. */
const KINDS = [
  { digits: 12, lines: 95, parities: PARITY, first: true },
  { digits: 8, lines: 67, parities: ['0000'], first: false },
];
/** @typedef {typeof KINDS[number]} Kind */

/** @param {string} code */
function linesOf(code) {
  const ean8 = code.length === 8;
  const d = [...code].map(Number);
  const parity = ean8 ? '0000' : PARITY[d.shift() || 0];
  const half = d.length / 2;
  return `101${d.slice(0, half).map((n, i) => (parity[i] === '1' ? B : A)[n]).join('')}01010${d.slice(half).map((n) => C[n]).join('')}101`;
}

/** @param {Float64Array} p @param {number} t */
const at = (p, t) => { const i = Math.floor(t); const f = t - i; return p[i] * (1 - f) + p[i + 1] * f; };

const like = new Float64Array(12 * 20);
const span = new Float64Array(SPAN);
/** The likeliest numbers for lines starting at x, each w wide: the best for each first digit, check digit right. @param {Float64Array} p @param {Kind} kind @param {number} x @param {number} w @param {number} blurAt @returns {{ code: string, sum: number }[]} */
function numbers(p, kind, x, w, blurAt) {
  if (x - w < 0 || x + (kind.lines + 1) * w >= p.length - 2) return [];
  const { a, b, c } = LOOKS[blurAt];
  const half = kind.digits / 2;
  for (let i = 0; i < kind.digits; i++) {
    const from = 2 + 7 * i + (i >= half ? 5 : 0);
    let mean = 0;
    for (let j = 0; j < SPAN; j++) mean += span[j] = at(p, x + (from + (j + 0.5) / S) * w - 0.5);
    mean /= SPAN;
    let size = 1e-9;
    for (let j = 0; j < SPAN; j++) { span[j] -= mean; size += span[j] ** 2; }
    size = Math.sqrt(size);
    for (let n = 0; n < 20; n++) {
      const t = i >= half ? c[n % 10] : n < 10 ? a[n] : b[n - 10];
      let v = 0;
      for (let j = 0; j < SPAN; j++) v += t[j] * span[j];
      like[i * 20 + n] = v / size;
    }
  }
  return kind.parities.map((parity, first) => {
    // The best way to each check total so far.
    let sums = new Float64Array(10).fill(-1e9);
    let codes = Array(10).fill('');
    sums[kind.first ? first : 0] = 0;
    if (kind.first) codes[first] = String(first);
    for (let i = 0; i < kind.digits; i++) {
      const row = i * 20 + (parity[i] === '1' ? 10 : 0);
      const times = i % 2 ? 1 : 3;
      const next = new Float64Array(10).fill(-1e9);
      const path = Array(10).fill('');
      for (let k = 0; k < 10; k++) {
        if (sums[k] < -1e8) continue;
        for (let n = 0; n < 10; n++) {
          const to = (k + times * n) % 10;
          const v = sums[k] + like[row + n];
          if (v > next[to]) { next[to] = v; path[to] = codes[k] + n; }
        }
      }
      sums = next;
      codes = path;
    }
    return { code: codes[0], sum: sums[0] / kind.digits };
  }).sort((m, n) => n.sum - m.sum);
}

const few = new Float64Array(SPAN / 2);
/** Roughly how like any barcode this is: each digit's best match, whatever number that makes. Given up on early when it's nothing like one. @param {Float64Array} p @param {Kind} kind @param {number} x @param {number} w */
function hint(p, kind, x, w) {
  if (x - w < 0 || x + (kind.lines + 1) * w >= p.length - 2) return -1;
  const half = kind.digits / 2;
  const n = SPAN / 2;
  let sum = 0;
  for (let i = 0; i < kind.digits; i++) {
    let t = x + (2 + 7 * i + (i >= half ? 5 : 0) + 1 / S) * w - 0.5;
    let mean = 0;
    for (let j = 0; j < n; j++, t += (2 / S) * w) { const k = t | 0; const v = p[k] + (t - k) * (p[k + 1] - p[k]); few[j] = v; mean += v; }
    mean /= n;
    let size = 1e-9;
    for (let j = 0; j < n; j++) { const v = few[j] - mean; few[j] = v; size += v * v; }
    const shapes = i >= half ? RIGHT : LEFT;
    let best = 0;
    for (let m = 0; m < shapes.length; m += n) {
      let v = 0;
      for (let j = 0; j < n; j++) v += shapes[m + j] * few[j];
      if (v > best) best = v;
    }
    sum += best / Math.sqrt(size);
    if (i === 3 && sum < 1.6) return -1;
  }
  return sum / kind.digits;
}

/** @type {Map<string, Float64Array>} */
let drawn = new Map();
/** How much of the whole strip this number explains, allowing for light that changes along it: 1 is all of it. @param {Float64Array} p @param {string} code @param {number} x @param {number} w @param {number} blurAt */
function fitOf(p, code, x, w, blurAt) {
  const key = `${code}/${blurAt}`;
  let z = drawn.get(key);
  if (!z) { z = blur(samples(`0000000${linesOf(code)}0000000`), BLURS[blurAt]).slice(3 * S, -3 * S); drawn.set(key, z); }
  const n = z.length;
  const m = Array.from({ length: 6 }, () => new Float64Array(7));
  const row = new Float64Array(7);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const u = (2 * i) / (n - 1) - 1;
    const q = at(p, Math.max(0, Math.min(p.length - 2, x + (-4 + (i + 0.5) / S) * w - 0.5)));
    row[0] = z[i]; row[1] = z[i] * u; row[2] = row[1] * u; row[3] = 1; row[4] = u; row[5] = u * u; row[6] = q;
    sum += q;
    for (let r = 0; r < 6; r++) for (let c = r; c < 7; c++) m[r][c] += row[r] * row[c];
  }
  for (let r = 1; r < 6; r++) for (let c = 0; c < r; c++) m[r][c] = m[c][r];
  const right = m.map((r) => r[6]);
  const by = new Float64Array(6);
  for (let r = 0; r < 6; r++) {
    let best = r;
    for (let i = r + 1; i < 6; i++) if (Math.abs(m[i][r]) > Math.abs(m[best][r])) best = i;
    [m[r], m[best]] = [m[best], m[r]];
    if (Math.abs(m[r][r]) < 1e-9) return 0;
    for (let i = r + 1; i < 6; i++) { const f = m[i][r] / m[r][r]; for (let c = r; c < 7; c++) m[i][c] -= f * m[r][c]; }
  }
  for (let r = 5; r >= 0; r--) { by[r] = m[r][6]; for (let c = r + 1; c < 6; c++) by[r] -= m[r][c] * by[c]; by[r] /= m[r][r]; }
  // Printed lines are darker than the paper all the way along.
  if (by[0] <= 0 || by[0] - Math.abs(by[1]) + Math.min(0, by[2]) < 0) return 0;
  let total = 0;
  for (let i = 0; i < n; i++) total += at(p, Math.max(0, Math.min(p.length - 2, x + (-4 + (i + 0.5) / S) * w - 0.5))) ** 2;
  const explained = by.reduce((a, b, i) => a + b * right[i], 0);
  const spread = total - (sum * sum) / n;
  return spread > 1e-6 ? 1 - (total - explained) / spread : 0;
}

/**
 * Where the lines might start and stop along a strip, the likeliest first. The edge of a label looks like a line too, so it's
 * the pairs with busy lines between them and plain paper just outside that count. @param {Float64Array} p @param {number} [most] @returns {[number, number][]}
 */
function ends(p, most = 4) {
  const n = 5;
  const sum = new Float64Array(p.length + 1);
  for (let i = 0; i < p.length; i++) { const k = Math.max(1, Math.min(p.length - 2, i)); sum[i + 1] = sum[i] + Math.abs(p[k + 1] - p[k - 1]) / 2; }
  /** How busy it is between two places. @param {number} from @param {number} to */
  const busy = (from, to) => { const [l, r] = [Math.max(0, Math.round(from)), Math.min(p.length, Math.round(to))]; return r > l ? (sum[r] - sum[l]) / (r - l) : 0; };
  const mid = p.length >> 1;
  const each = Array.from(p, (_, i) => busy(i - n, i + n + 1));
  const usual = each.slice(Math.max(0, mid - 120), mid + 120).sort((x, y) => x - y)[Math.floor(Math.min(240, p.length) * 0.6)];
  /** @type {number[]} */
  const starts = [];
  /** @type {number[]} */
  const stops = [];
  for (const f of [0.5, 0.3, 0.18]) {
    for (let i = 1; i < p.length; i++) {
      const [was, is] = [each[i - 1] > f * usual, each[i] > f * usual];
      if (is && !was && starts.every((v) => Math.abs(v - i - n + 1) > 4)) starts.push(i + n - 1);
      if (was && !is && stops.every((v) => Math.abs(v - i + n) > 4)) stops.push(i - n);
    }
  }
  /** @type {{ at: [number, number], score: number }[]} */
  const pairs = [];
  for (const l of starts) {
    for (const r of stops) {
      const long = r - l;
      if (long < 125 || Math.abs((l + r) / 2 - mid) > long * 0.45) continue;
      const edge = Math.max(6, long * 0.07);
      const inside = busy(l, r);
      // The plainest stretch inside: a gap as wide as the paper round a barcode means it isn't all one barcode.
      let gap = inside;
      for (let i = l; i + edge * 1.1 < r; i += 3) gap = Math.min(gap, busy(i, i + edge * 1.1));
      pairs.push({ at: [l, r], score: (inside + gap - busy(l - edge, l - 2) - busy(r + 2, r + edge)) / inside });
    }
  }
  pairs.sort((x, y) => y.score - x.score);
  /** @type {[number, number][]} */
  const out = [];
  for (const { at: [l, r] } of pairs) if (out.length < most && out.every((o) => Math.abs(o[0] - l) + Math.abs(o[1] - r) > 9)) out.push([l, r]);
  return out;
}

/** The best number for a strip of paper-is-light samples, two to a dot. @param {Float64Array} light @returns {Read | null} */
export function readStrip(light) {
  drawn = new Map();
  const ink = light.map((v) => -v);
  const back = Float64Array.from(ink).reverse();
  /** @type {{ code: string, fit: number, line: number }[]} */
  const found = [];
  for (const [from, to] of ends(ink)) {
    for (const p of [ink, back]) {
      const [l, r] = p === ink ? [from, to] : [p.length - 1 - to, p.length - 1 - from];
      for (const kind of KINDS) {
        const w0 = (r - l) / kind.lines;
        if (w0 < 1.8) continue;
        /** @type {{ sum: number, x: number, w: number, f: number, o: number }[]} */
        const tries = [];
        /** @param {number} f @param {number} o */
        const attempt = (f, o) => {
          const w = f * w0;
          const x = (l + r) / 2 - (kind.lines / 2 - o) * w;
          const sum = hint(p, kind, x, w);
          if (sum > 0.45) tries.push({ sum, x, w, f, o });
        };
        // Everywhere roughly, then closely around the best few.
        for (let f = 0.92; f < 1.07; f += 0.02) for (let o = -4; o <= 4; o += 1) attempt(f, o);
        tries.sort((a, b) => b.sum - a.sum);
        for (const t of tries.slice(0, 4)) {
          for (let df = -0.012; df < 0.013; df += 0.006) for (let d = -0.5; d <= 0.5; d += 0.25) if (df || d) attempt(t.f + df, t.o + d);
        }
        tries.sort((a, b) => b.sum - a.sum);
        for (const t of tries.slice(0, 4)) {
          if (t.sum < 0.72) continue;
          for (let s = 0; s < BLURS.length; s++) {
            for (const dx of [-0.25, 0, 0.25]) {
              for (const dw of [-0.004, 0, 0.004]) {
                const w = t.w * (1 + dw);
                const x = t.x + dx * t.w - (kind.lines / 2) * dw * t.w;
                for (const { code } of numbers(p, kind, x, w, s).slice(0, 2)) found.push({ code, fit: fitOf(p, code, x, w, s), line: w / 2 });
              }
            }
          }
        }
      }
      const read = pick(found);
      if (certain(read)) return read;
    }
  }
  return pick(found);
}

/** The best of what was found, and how clearly. @param {{ code: string, fit: number, line: number }[]} found @returns {Read | null} */
function pick(found) {
  if (!found.length) return null;
  const best = found.reduce((a, b) => (b.fit > a.fit ? b : a));
  const next = found.reduce((m, f) => (f.code !== best.code && f.fit > m ? f.fit : m), 0);
  return { ...best, clear: (1 - next) / Math.max(1e-6, 1 - best.fit) };
}

/** Sums over a square around each block. @param {Float64Array} a @param {number} w @param {number} h @param {number} n */
function around(a, w, h, n) {
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0, r = 0; x < w; x++) { r += a[y * w + x]; sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + r; }
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [t, b, l, r] = [Math.max(0, y - n), Math.min(h, y + n), Math.max(0, x - n), Math.min(w, x + n)];
      out[y * w + x] = (sum[b * (w + 1) + r] - sum[t * (w + 1) + r] - sum[b * (w + 1) + l] + sum[t * (w + 1) + l]) / (4 * n * n);
    }
  }
  return out;
}

/** Places that look striped, the most striped first. @param {Grey} g @param {number} most @returns {{ x: number, y: number, angle: number }[]} */
export function striped(g, most) {
  const D = 8;
  const w = Math.floor(g.w / D);
  const h = Math.floor(g.h / D);
  const across = new Float64Array(w * h);
  const slant = new Float64Array(w * h);
  for (let by = 0; by < h; by++) {
    for (let bx = 0; bx < w; bx++) {
      let xx = 0; let yy = 0; let xy = 0;
      for (let y = Math.max(1, by * D); y < Math.min(g.h - 1, by * D + D); y += 2) {
        for (let i = y * g.w + Math.max(1, bx * D), e = y * g.w + Math.min(g.w - 1, bx * D + D); i < e; i++) {
          const dx = (g.data[i + 1] - g.data[i - 1]) / 2;
          const dy = (g.data[i + g.w] - g.data[i - g.w]) / 2;
          xx += dx * dx; yy += dy * dy; xy += dx * dy;
        }
      }
      // Every block counts about the same, however strong its lines.
      const k = 1 / (xx + yy + 5 * D * D);
      across[by * w + bx] = (xx - yy) * k;
      slant[by * w + bx] = 2 * xy * k;
    }
  }
  const X = around(across, w, h, 4);
  const Y = around(slant, w, h, 4);
  const score = X.map((v, i) => Math.hypot(v, Y[i]));
  /** @type {{ x: number, y: number, angle: number }[]} */
  const out = [];
  for (let tries = 0; tries < most * 3 && out.length < most; tries++) {
    let i = 0;
    for (let j = 1; j < score.length; j++) if (score[j] > score[i]) i = j;
    if (score[i] < 0.35) break;
    const [px, py] = [i % w, Math.floor(i / w)];
    const a = 0.5 * Math.atan2(Y[i], X[i]);
    const [c, s, c2, s2] = [Math.cos(a), Math.sin(a), Math.cos(2 * a), Math.sin(2 * a)];
    let [cx, cy] = [px, py];
    // To the middle of the blocks nearby with lines the same way.
    for (let again = 0; again < 4; again++) {
      const xs = []; const ys = [];
      for (let y = Math.max(0, py - 26); y < Math.min(h, py + 27); y++) {
        for (let x = Math.max(0, px - 26); x < Math.min(w, px + 27); x++) {
          const j = y * w + x;
          if (across[j] * c2 + slant[j] * s2 > 0.35 && Math.abs((x - cx) * c + (y - cy) * s) < 22 && Math.abs((y - cy) * c - (x - cx) * s) < 12) { xs.push(x); ys.push(y); }
        }
      }
      if (xs.length < 10) break;
      xs.sort((m, n) => m - n); ys.sort((m, n) => m - n);
      cx = xs[xs.length >> 1]; cy = ys[ys.length >> 1];
    }
    for (let y = Math.max(0, py - 9); y < Math.min(h, py + 10); y++) for (let x = Math.max(0, px - 9); x < Math.min(w, px + 10); x++) score[y * w + x] = 0;
    const spot = { x: (cx + 0.5) * D, y: (cy + 0.5) * D, angle: a };
    if (out.every((o) => Math.hypot(o.x - spot.x, o.y - spot.y) > 24)) out.push(spot);
  }
  return out;
}

/** The light along a line across the bars, averaged along them. @param {Grey} g @param {{ x: number, y: number, angle: number }} spot @param {number} long @param {number} deep */
export function stripAt(g, spot, long, deep) {
  const n = long * 2;
  const out = new Float64Array(n);
  const [c, s] = [Math.cos(spot.angle), Math.sin(spot.angle)];
  for (let i = 0; i < n; i++) {
    const u = i / 2 - long / 2;
    for (let v = -deep / 2; v < deep / 2; v++) {
      const x = Math.max(0, Math.min(g.w - 2, spot.x + u * c - v * s));
      const y = Math.max(0, Math.min(g.h - 2, spot.y + u * s + v * c));
      const [x0, y0] = [Math.floor(x), Math.floor(y)];
      const [a, b, j] = [x - x0, y - y0, y0 * g.w + x0];
      out[i] += (g.data[j] * (1 - a) + g.data[j + 1] * a) * (1 - b) + (g.data[j + g.w] * (1 - a) + g.data[j + g.w + 1] * a) * b;
    }
    out[i] /= deep;
  }
  return out;
}

/** Turns a spot to where its lines are sharpest: a degree out smears thin lines together. @param {Grey} g @param {{ x: number, y: number, angle: number }} spot @param {number} deep */
function lineUp(g, spot, deep) {
  let best = { spot, much: -1 };
  /** @param {number} angle */
  const turn = (angle) => {
    const p = stripAt(g, { ...spot, angle }, 200, deep);
    let much = 0;
    for (let i = 2; i < p.length; i++) much += (p[i] - p[i - 2]) ** 2;
    if (much > best.much) best = { spot: { ...spot, angle }, much };
  };
  for (let d = -8; d <= 8; d += 2) turn(spot.angle + (d * Math.PI) / 180);
  const near = best.spot.angle;
  for (const d of [-1, -0.5, 0.5, 1]) turn(near + (d * Math.PI) / 180);
  return best.spot;
}

/** Half the size, for a barcode held close. @param {Grey} g @returns {Grey} */
function half(g) {
  const [w, h] = [g.w >> 1, g.h >> 1];
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0, i = 2 * y * g.w; x < w; x++, i += 2) data[y * w + x] = (g.data[i] + g.data[i + 1] + g.data[i + g.w] + g.data[i + g.w + 1]) / 4;
  }
  return { data, w, h };
}


/** Smaller, for a barcode held close, and as it is, for one further off. Each picture starts with the next, as there may not be time for all. @param {Grey} g @param {number} turn @returns {[Grey, number][]} */
function sizes(g, turn) {
  const h = half(g);
  /** @type {[Grey, number][]} */
  const all = [[h, 2], [g, 1], [half(h), 4]];
  return [...all.slice(turn % 3), ...all.slice(0, turn % 3)];
}

/** How long to spend on a picture: a sharp one takes a tenth of a second, and there's always another coming. */
const LONG_MS = 400;

/** Whether to believe it. Seen twice in separate pictures as well, before it's used. @param {Read | null} read */
export const sure = (read) => !!read && (read.code.length === 8 ? read.fit >= 0.95 && read.clear >= 2 : read.fit >= 0.92 && read.clear >= 1.6);

/** Whether one look is enough: right ones stand well apart from guesses. @param {Read | null} read */
export const certain = (read) => !!read && read.code.length === 13 && read.fit >= 0.955 && read.clear >= 2.4;

/** Places looked at before, in the same size of picture, and how often nothing was read there. @typedef {{ x: number, y: number, angle: number, size: number, times: number }[]} Known */

/**
 * The barcode in a picture; the nearest to one when none can be believed.
 * @param {Grey} g @param {number} [most] places to look, at each size
 * @param {Known} [known] kept from one picture to the next: what stays put and never reads (a door frame) is mostly passed over
 * @param {number} [turn] how many pictures there have been
 * @returns {Read | null}
 */
export function readBarcode(g, most = 3, known = [], turn = 0) {
  const start = performance.now();
  /** @type {Read | null} */
  let best = null;
  /** @type {Known} */
  const now = [];
  for (const [picture, size] of /** @type {[Grey, number][]} */ (sizes(g, turn))) {
    if (performance.now() - start > LONG_MS) break;
    let looked = 0;
    for (const spot of striped(picture, known.length ? most * 2 : most)) {
      const before = known.find((k) => k.size === size && Math.hypot(k.x - spot.x, k.y - spot.y) < 10 && Math.abs(Math.sin(k.angle - spot.angle)) < 0.05);
      const times = (before?.times || 0) + 1;
      now.push({ ...spot, size, times });
      // Still tried now and then: it could be a barcode held very still.
      if (looked >= most || (times > 12 && times % 3)) continue;
      if (looked && performance.now() - start > LONG_MS) break;
      looked++;
      const deep = size === 1 ? 50 : 30;
      const read = readStrip(stripAt(picture, lineUp(picture, spot, deep), 440, deep));
      if (!read) continue;
      read.line *= size;
      if (sure(read)) { known.length = 0; return read; }
      if (!best || read.fit > best.fit) best = read;
    }
  }
  known.splice(0, known.length, ...now);
  return best;
}
