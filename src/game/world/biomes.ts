import { fbm, hash2, smoothstep, vnoise, type RGB } from '../../core/math';

export const BIOMES = ['garden', 'stream', 'temple', 'ruins', 'bamboo', 'deep', 'reef', 'beach', 'zen', 'sakura', 'kelp', 'lotus', 'crystal', 'village', 'mangrove', 'frost', 'victoria'] as const;
export type BiomeId = (typeof BIOMES)[number];
export type BiomeW = Record<BiomeId, number>;

const W = (o: Partial<BiomeW>): BiomeW => Object.fromEntries(BIOMES.map(b => [b, o[b] ?? 0])) as BiomeW;

/** Lily pad density (none over beaches and the deep or dark biomes). */
export const PAD_MUL: BiomeW = W({ garden: 1, temple: 1.3, ruins: 0.55, bamboo: 0.5, zen: 0.12, sakura: 0.6, lotus: 2, village: 0.22, mangrove: 0.35, frost: 0.15 });

/**
 * How the water looks over each biome: `clear` whitens the water filter, `veil` thins the water
 * colour layer, `tint` (weighted by `tintK`) colours it and `caustic` scales the light network.
 */
interface WaterLook { clear: number; veil: number; tint: RGB; tintK: number; caustic: number }
const WATER: Partial<Record<BiomeId, WaterLook>> = {
  beach: { clear: 0.52, veil: 0.82, tint: [64, 196, 214], tintK: 0.5, caustic: 0.9 },
  reef: { clear: 0.2, veil: 0.45, tint: [64, 196, 214], tintK: 0, caustic: 0 },
  deep: { clear: 0, veil: 0, tint: [0, 0, 0], tintK: 0, caustic: -0.75 },
  zen: { clear: 0.32, veil: 0.45, tint: [196, 210, 206], tintK: 0.12, caustic: 0.25 },
  sakura: { clear: 0.46, veil: 0.66, tint: [246, 186, 208], tintK: 0.14, caustic: 0.2 },
  kelp: { clear: -0.04, veil: -0.08, tint: [30, 112, 98], tintK: 0.42, caustic: -0.2 },
  lotus: { clear: 0.06, veil: 0, tint: [98, 152, 102], tintK: 0.22, caustic: -0.1 },
  crystal: { clear: -0.14, veil: -0.2, tint: [24, 36, 76], tintK: 0.7, caustic: -0.6 },
  village: { clear: 0.16, veil: 0.28, tint: [70, 118, 126], tintK: 0.22, caustic: -0.1 },
  mangrove: { clear: 0.22, veil: 0.32, tint: [222, 172, 78], tintK: 0.5, caustic: 0.25 },
  frost: { clear: 0.42, veil: 0.62, tint: [176, 220, 242], tintK: 0.4, caustic: 0.35 },
  victoria: { clear: 0.02, veil: 0, tint: [86, 134, 90], tintK: 0.25, caustic: -0.1 },
};
export function waterLook(w: BiomeW) {
  let clear = 0, veil = 0, caustic = 0, tk = 0;
  const t: RGB = [0, 0, 0];
  for (const b of BIOMES) {
    const L = WATER[b], k = b === 'stream' ? 0 : w[b];
    if (!L || !k) continue;
    clear += L.clear * k; veil += L.veil * k; caustic += L.caustic * k;
    if (L.tintK) { tk += L.tintK * k; t[0] += L.tint[0] * L.tintK * k; t[1] += L.tint[1] * L.tintK * k; t[2] += L.tint[2] * L.tintK * k; }
  }
  if (tk) { t[0] /= tk; t[1] /= tk; t[2] /= tk; }
  return { clear, veil, caustic, tint: t, tintK: tk };
}

const out = W({ garden: 1 });

// ---------------------------------------------------------------- regions
// The pond beyond the home garden is a patchwork of large organic regions (a warped, soft
// Voronoi): every cell is one biome, and neighbouring cells melt into each other at their borders.
const REGION: [BiomeId, number][] = [
  ['garden', 2], ['temple', 1], ['ruins', 1], ['bamboo', 1], ['reef', 1], ['beach', 1],
  ['zen', 0.9], ['sakura', 1], ['kelp', 1], ['lotus', 1], ['crystal', 0.8], ['village', 0.8],
  ['mangrove', 0.85], ['frost', 0.85], ['victoria', 0.85],
];
const REGION_SUM = REGION.reduce((a, r) => a + r[1], 0);
const RCELL = 1250, RSOFT = 70;
const regionPick = (cx: number, cy: number, seed: number): BiomeId => {
  let h = hash2(cx, cy, seed) * REGION_SUM;
  for (const [b, w] of REGION) if ((h -= w) < 0) return b;
  return 'garden';
};
/** biome of a region cell (a cell avoids repeating its left and upper neighbours) */
function regionOf(cx: number, cy: number): BiomeId {
  const a = regionPick(cx, cy, 707);
  if (a !== regionPick(cx - 1, cy, 707) && a !== regionPick(cx, cy - 1, 707)) return a;
  return regionPick(cx, cy, 708);
}
const rd = new Float64Array(9);
const rb: BiomeId[] = new Array(9);
function regions(x: number, y: number, o: BiomeW, share: number) {
  // organic borders: the lookup point is warped by a slow noise
  const qx = x + 340 * (fbm(x / 700, y / 700, 611, 2) - 0.5), qy = y + 340 * (fbm(x / 700 + 9, y / 700 - 4, 612, 2) - 0.5);
  const gx = Math.floor(qx / RCELL), gy = Math.floor(qy / RCELL);
  let f1 = 1e9, i = 0;
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++, i++) {
    const cx = gx + ox, cy = gy + oy;
    const px = (cx + 0.15 + 0.7 * hash2(cx, cy, 709)) * RCELL, py = (cy + 0.15 + 0.7 * hash2(cx, cy, 710)) * RCELL;
    rd[i] = Math.hypot(qx - px, qy - py); rb[i] = regionOf(cx, cy);
    if (rd[i] < f1) f1 = rd[i];
  }
  let tot = 0;
  for (i = 0; i < 9; i++) { rd[i] = rd[i] - f1 > RSOFT * 8 ? 0 : Math.exp(-(rd[i] - f1) / RSOFT); tot += rd[i]; }
  for (i = 0; i < 9; i++) if (rd[i]) o[rb[i]] += (rd[i] / tot) * share;
}

/**
 * Smooth biome weights at a world position (they sum to 1).
 * Deep lakes come from a large depth noise, streams from long meandering lines, and everything
 * else from the region patchwork. The area around the start is always a calm koi garden.
 * `floor`: weights for drawing the floor. Streams are a current flowing *over* the floor, so they
 * don't take any share there: the other biomes keep their full weights (they sum to 1 without the
 * stream) and `o.stream` holds the raw current strength, used as an overlay.
 */
export function biomeAt(x: number, y: number, o: BiomeW = out, floor = false): BiomeW {
  for (const b of BIOMES) o[b] = 0;
  const depth = fbm(x / 1700, y / 1700, 101, 2);
  const home = smoothstep(500, 950, Math.hypot(x, y));
  let deep = smoothstep(0.4, 0.32, depth) * home;
  // only the stretches that run (as `streamAt`): the floor's bands, the push, the specks and the
  // veil all follow the very same streams
  const streamW = home > 0 ? currentAt(STREAMS, x, y) * (1 - deep) * home : 0;
  const stream = floor ? 0 : streamW;
  const k = 1 - stream;
  deep *= k;
  const land = k - deep; // what is left for the regions (and the home garden)
  if (home > 0) regions(x, y, o, land * home);
  o.garden += land * (1 - home);
  o.deep = deep;
  o.stream = floor ? streamW : stream;
  return o;
}

export function dominant(w: BiomeW): BiomeId {
  let best: BiomeId = 'garden', v = -1;
  for (const b of BIOMES) if (w[b] > v) { v = w[b]; best = b; }
  return best;
}

export const weighted = (w: BiomeW, table: BiomeW) => BIOMES.reduce((a, b) => a + w[b] * table[b], 0);

// ---------------------------------------------------------------- currents
/**
 * Currents are long meandering lines crossing the pond side by side, one per lane: a wavy curve along
 * one axis, so it can't close on itself nor spread into a pool, and it keeps its width all along.
 * (They used to be level lines of a noise, which do both: whole whirlpools of currents.) Only some
 * stretches of each line run; they fade in and out at their ends.
 */
interface Currents {
  /** axis they follow (unit vector) */
  ax: number; ay: number;
  /** width of a lane (one line in each; the bends never leave it) */
  gap: number;
  /** distance from the line where the water is calm again, and where it runs at its strongest */
  half: number; core: number;
  /** the meanders: length and reach on each side */
  bends: [number, number][];
  /** length of the stretches, and how few of them run (0..1, higher: fewer) */
  run: number; keep: number;
  seed: number;
}
const axis = (a: number) => ({ ax: Math.cos(a), ay: Math.sin(a) });
/** Streams: narrow winding brooks over the floor (none over the deep). */
const STREAMS: Currents = { ...axis(1.95), gap: 4600, half: 62, core: 28, bends: [[1900, 800], [700, 130]], run: 2600, keep: 0.6, seed: 303 };
/** Carrier currents: a few long, broad "highways" of fast water, carrying the koi far without effort. */
const JETS: Currents = { ...axis(0.35), gap: 11000, half: 85, core: 38, bends: [[5200, 1900], [1900, 350]], run: 6500, keep: 0.56, seed: 808 };

/** where the line of lane `k` passes, `u` along the axis */
function lineAt(c: Currents, u: number, k: number) {
  let v = k * c.gap;
  for (let i = 0; i < c.bends.length; i++) v += (vnoise(u / c.bends[i][0], k, c.seed + i) - 0.5) * 2 * c.bends[i][1];
  return v;
}
const slopeAt = (c: Currents, u: number, k: number) => (lineAt(c, u + 4, k) - lineAt(c, u - 4, k)) / 8;

/** how strong a current runs at a point, 0..1 */
function currentAt(c: Currents, x: number, y: number): number {
  const u = x * c.ax + y * c.ay, v = y * c.ax - x * c.ay, k = Math.round(v / c.gap);
  const off = Math.abs(v - lineAt(c, u, k));
  if (off > c.half * 2.5) return 0;
  const run = smoothstep(c.keep, c.keep + 0.08, vnoise(u / c.run, k, c.seed + 9));
  if (run <= 0) return 0;
  return smoothstep(c.half, c.core, off / Math.hypot(1, slopeAt(c, u, k))) * run;
}
/** direction of a current (along its line, one way for each line) as a unit vector */
function currentFlow(c: Currents, x: number, y: number): [number, number] {
  const u = x * c.ax + y * c.ay, k = Math.round((y * c.ax - x * c.ay) / c.gap);
  const s = slopeAt(c, u, k), l = (hash2(k, 5, c.seed) < 0.5 ? -1 : 1) / Math.hypot(1, s);
  return [(c.ax - s * c.ay) * l, (c.ay + s * c.ax) * l];
}

/** how strong a stream runs at a point (cheap: no region lookup), 0..1; the same as `biomeAt(…).stream` */
export function streamAt(x: number, y: number): number {
  const w = currentAt(STREAMS, x, y);
  if (w <= 0) return 0;
  const home = smoothstep(500, 950, Math.hypot(x, y));
  return home <= 0 ? 0 : w * (1 - smoothstep(0.4, 0.32, fbm(x / 1700, y / 1700, 101, 2)) * home) * home;
}
export const streamFlow = (x: number, y: number) => currentFlow(STREAMS, x, y);

/** how strong a carrier current runs at a point, 0..1 (none around the home garden) */
export const jetAt = (x: number, y: number) => currentAt(JETS, x, y) * smoothstep(900, 1500, Math.hypot(x, y));
export const jetFlow = (x: number, y: number) => currentFlow(JETS, x, y);

// ---------------------------------------------------------------- floor shaders
// Each writes an albedo color into `c` for a world position. `inv` is world units per pixel.

export type Shader = (wx: number, wy: number, inv: number, c: number[]) => void;

export const deepShader: Shader = (wx, wy, _inv, c) => {
  const n = fbm(wx / 90, wy / 90, 11, 3);
  const l = 0.85 + 0.3 * n;
  c[0] = 64 * l; c[1] = 80 * l; c[2] = 86 * l;
  if (hash2(Math.floor(wx / 2), Math.floor(wy / 2), 12) > 0.96) { c[0] += 10; c[1] += 12; c[2] += 12; }
};

export const streamShader: Shader = (wx, wy, _inv, c) => {
  // smooth pale sand washed by the current, with soft darker silt veins
  const n = fbm(wx / 55, wy / 55, 22, 3);
  const vein = smoothstep(0.08, 0.0, Math.abs(fbm(wx / 90, wy / 90, 25, 2) - 0.5));
  let l = 0.9 + 0.14 * n - 0.1 * vein;
  l = Math.round(l * 12) / 12; // gentle posterisation, no speckle
  c[0] = 198 * l; c[1] = 192 * l; c[2] = 170 * l;
  // occasional smooth river stones
  const sx = Math.floor(wx / 34), sy = Math.floor(wy / 34);
  if (hash2(sx, sy, 23) < 0.28) {
    const cx = (sx + 0.3 + 0.4 * hash2(sx, sy, 26)) * 34, cy = (sy + 0.3 + 0.4 * hash2(sx, sy, 27)) * 34;
    const r = 4 + hash2(sx, sy, 24) * 6;
    const dx = (wx - cx) / r, dy = (wy - cy) / (r * 0.72);
    const q = dx * dx + dy * dy;
    if (q < 1) { const k = q > 0.7 ? 0.78 : dx + dy < -0.5 ? 1.12 : 0.97; c[0] = 152 * k; c[1] = 154 * k; c[2] = 150 * k; }
    else if (q < 1.45) { c[0] *= 0.9; c[1] *= 0.9; c[2] *= 0.92; } // contact shadow
  }
};

export const templeShader: Shader = (wx, wy, inv, c) => {
  const T = 24;
  const row = Math.floor(wy / T);
  const ox = (row % 2) * T * 0.5;
  const tx = Math.floor((wx + ox) / T);
  const fx = ((wx + ox) / T) - tx, fy = wy / T - row;
  const g = 1.4 / T + inv / T;
  const tone = 0.86 + 0.2 * hash2(tx, row, 31);
  let r = 170 * tone, gg = 165 * tone, b = 150 * tone;
  const moss = fbm(wx / 30, wy / 30, 32, 2);
  if (fx < g || fy < g) { // grout
    r = 96; gg = 100; b = 86;
    if (moss > 0.5) { r = 92; gg = 124; b = 78; }
  } else {
    if (moss > 0.66) { r = r * 0.7 + 30; gg = gg * 0.7 + 50; b = b * 0.7 + 18; }
    // bevel light
    if (fx < g * 2.5 || fy < g * 2.5) { r *= 1.08; gg *= 1.08; b *= 1.08; }
    if (fx > 1 - g * 2.5 || fy > 1 - g * 2.5) { r *= 0.88; gg *= 0.88; b *= 0.88; }
    // hairline cracks
    if (Math.abs(vnoise(wx / 6, wy / 6, 33) - 0.5) < 0.02) { r *= 0.8; gg *= 0.8; b *= 0.8; }
  }
  // submerged stone lanterns (seen from above)
  const L = 150;
  const lx = Math.floor(wx / L), ly = Math.floor(wy / L);
  if (hash2(lx, ly, 34) < 0.3) {
    const cx = (lx + 0.5) * L, cy = (ly + 0.5) * L;
    const dx = wx - cx, dy = wy - cy;
    const ad = Math.max(Math.abs(dx), Math.abs(dy));
    const rd = Math.hypot(dx, dy);
    if (ad < 10) {
      let l = rd < 6.5 ? (rd < 2.5 ? 0.45 : 1.12 - (dx + dy) * 0.02) : 0.9 - (dx + dy) * 0.012;
      if (ad > 9 - inv) l *= 0.6;
      if (rd > 6.5 - inv && rd < 6.5 + inv * 0.5) l *= 0.65;
      r = 150 * l; gg = 150 * l; b = 142 * l;
    } else if (ad < 12.5) { r *= 0.72; gg *= 0.74; b *= 0.76; }
  }
  c[0] = r; c[1] = gg; c[2] = b;
};

/**
 * Sunken temple: whole wooden decks lying on the silt. Each deck is one rotated rectangle made of
 * parallel planks with ragged, broken ends and a few missing boards. Decks live on a checkerboard of
 * large cells with bounded size, so two decks can never overlap or cut through each other.
 */
const DECK = 170;
function deckAt(wx: number, wy: number, inv: number): number[] | null {
  const gx = Math.floor(wx / DECK), gy = Math.floor(wy / DECK);
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const cx = gx + ox, cy = gy + oy;
    if (((cx + cy) & 1) !== 0 || hash2(cx, cy, 61) > 0.62) continue;
    const ccx = (cx + 0.4 + 0.2 * hash2(cx, cy, 62)) * DECK, ccy = (cy + 0.4 + 0.2 * hash2(cx, cy, 63)) * DECK;
    const ang = hash2(cx, cy, 64) * Math.PI;
    const halfL = 34 + hash2(cx, cy, 65) * 32;   // along the planks
    const halfW = 22 + hash2(cx, cy, 66) * 20;   // across the planks
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const dx = wx - ccx, dy = wy - ccy;
    const u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
    if (Math.abs(v) > halfW + 3 || Math.abs(u) > halfL + 8) continue;
    const plankW = 7;
    const pi = Math.floor((v + halfW) / plankW);
    const fv = (v + halfW) / plankW - pi;
    // each plank has its own ragged length (broken ends) and some are missing
    const seed = cx * 131 + cy * 977;
    const len = halfL * (0.72 + 0.28 * hash2(pi, seed, 67)) + 8 * hash2(pi, seed, 68);
    const missing = hash2(pi, seed, 69) < 0.16;
    const inside = Math.abs(v) <= halfW && Math.abs(u) <= len && !missing;
    if (!inside) {
      // soft contact shadow just around the deck outline
      if (Math.abs(v) <= halfW + 2.5 && Math.abs(u) <= halfL + 2.5) return [-1];
      continue;
    }
    const tone = 0.78 + 0.26 * hash2(pi, seed, 70);
    const grain = 0.93 + 0.07 * Math.sin(u * 0.8 + 6 * vnoise(u / 12, pi + seed, 71));
    let l = tone * grain;
    if (fv < 0.14 + inv / plankW) l *= 0.5;                 // seam between planks
    if (Math.abs(u) > len - 1.2 - inv) l *= 0.7;            // darker broken end
    const nail = Math.abs(Math.abs(u) - halfL * 0.7) < 0.9 && Math.abs(fv - 0.55) < 0.12;
    if (nail) l *= 0.45;
    const moss = fbm(wx / 18, wy / 18, 72, 2) > 0.64;
    return moss ? [104 * l, 124 * l, 70 * l] : [156 * l, 112 * l, 70 * l];
  }
  return null;
}

/** Round stone pillar stumps of the old temple, seen from above. Returns a colour, 'shadow' or null. */
function stoneAt(wx: number, wy: number, inv: number): number[] | 'shadow' | null {
  const T = 120;
  const tx = Math.floor(wx / T), ty = Math.floor(wy / T);
  if (hash2(tx, ty, 48) >= 0.3) return null;
  const cx = (tx + 0.3 + 0.4 * hash2(tx, ty, 49)) * T, cy = (ty + 0.3 + 0.4 * hash2(tx, ty, 50)) * T;
  const R = 7 + hash2(tx, ty, 51) * 4;
  const dx = wx - cx, dy = wy - cy, d = Math.hypot(dx, dy);
  if (d < R) {
    let l = 1.05 - (dx + dy) / R * 0.18;                         // lit from the top-left
    if (d > R - 1.2 - inv) l *= 0.62;                              // outer rim
    else if (Math.abs(d - R * 0.62) < 0.6 + inv * 0.5) l *= 0.8;   // carved ring
    return vnoise(wx / 4, wy / 4, 52) > 0.66 ? [108 * l, 128 * l, 84 * l] : [150 * l, 148 * l, 138 * l];
  }
  return d < R + 3 ? 'shadow' : null;
}

export const ruinsShader: Shader = (wx, wy, inv, c) => {
  // stones always sit on top of the wooden planks
  const stone = stoneAt(wx, wy, inv);
  if (stone && stone !== 'shadow') { c[0] = stone[0]; c[1] = stone[1]; c[2] = stone[2]; return; }
  const sh = stone === 'shadow' ? 0.75 : 1;
  // dark silt
  const n = fbm(wx / 70, wy / 70, 41, 2);
  let r = 92 + 20 * n, g = 92 + 18 * n, b = 80 + 14 * n;
  const deck = deckAt(wx, wy, inv);
  if (deck && deck[0] >= 0) { c[0] = deck[0] * sh; c[1] = deck[1] * sh; c[2] = deck[2] * sh; return; }
  if (deck) { r *= 0.78; g *= 0.78; b *= 0.8; }
  // a few loose single planks drifting on the silt
  const P = 64;
  const px = Math.floor(wx / P), py = Math.floor(wy / P);
  if (((px + py) & 1) === 1 && hash2(px, py, 73) < 0.3) {
    const ccx = (px + 0.5) * P, ccy = (py + 0.5) * P, ang = hash2(px, py, 74) * Math.PI;
    const u = (wx - ccx) * Math.cos(ang) + (wy - ccy) * Math.sin(ang);
    const v = -(wx - ccx) * Math.sin(ang) + (wy - ccy) * Math.cos(ang);
    const hl = 12 + hash2(px, py, 75) * 12;
    if (Math.abs(u) < hl && Math.abs(v) < 3.2) {
      let l = (0.85 + 0.08 * Math.sin(u * 0.9)) * sh;
      if (Math.abs(v) > 2.6 - inv || Math.abs(u) > hl - 1) l *= 0.65;
      c[0] = 146 * l; c[1] = 106 * l; c[2] = 68 * l; return;
    }
  }
  c[0] = r * sh; c[1] = g * sh; c[2] = b * sh;
};

export const bambooShader: Shader = (wx, wy, _inv, c) => {
  const n = fbm(wx / 60, wy / 60, 51, 2);
  let r = 128 + 20 * n, g = 124 + 22 * n, b = 92 + 10 * n;
  // fallen bamboo leaves: thin slanted blades
  const C = 5;
  const hx = Math.floor(wx / C), hy = Math.floor(wy / C);
  const h = hash2(hx, hy, 52);
  if (h < 0.55) {
    const a = hash2(hx, hy, 53) * Math.PI;
    const cx = (hx + 0.5) * C, cy = (hy + 0.5) * C;
    const dx = wx - cx, dy = wy - cy;
    const u = dx * Math.cos(a) + dy * Math.sin(a), v = -dx * Math.sin(a) + dy * Math.cos(a);
    if (Math.abs(u) < 3.2 && Math.abs(v) < 0.75 * (1 - Math.abs(u) / 3.4)) {
      const k = hash2(hx, hy, 54);
      const col = k < 0.4 ? [170, 160, 80] : k < 0.75 ? [140, 150, 70] : [150, 110, 60];
      r = col[0]; g = col[1]; b = col[2];
    }
  }
  // long shadows of bamboo stalks above the water
  const s = (wx * 0.8 + wy * 0.35) % 31;
  if ((s + 31) % 31 < 2.2) { r *= 0.78; g *= 0.8; b *= 0.82; }
  c[0] = r; c[1] = g; c[2] = b;
};

/**
 * Coral reef: bright rippled sand packed with corals of every colour, no stones.
 * Corals sit on a jittered grid (most cells filled, neighbours may overlap a little: the higher one wins)
 * and come in five shapes seen from above: brain, branching, table, finger clusters and tube clusters.
 * Two corals that overlap never share a colour nor (when possible) a shape: cells are resolved in
 * 3x3 classes, each one avoiding what its already-resolved overlapping neighbours took.
 */
const CORAL: number[][] = [
  [255, 112, 150], [255, 150, 72], [250, 212, 84], [190, 112, 232], [238, 76, 92],
  [86, 204, 222], [150, 222, 110], [255, 172, 204], [120, 142, 255], [255, 122, 44], [232, 96, 196],
];
const RC = 20, CTYPES = 5;
interface Coral { x: number; y: number; R: number; z: number; type: number; col: number }
const coralGeo = (hx: number, hy: number) => hash2(hx, hy, 92) > 0.84 ? null : {
  x: (hx + 0.2 + 0.6 * hash2(hx, hy, 93)) * RC, y: (hy + 0.2 + 0.6 * hash2(hx, hy, 94)) * RC,
  R: 5.5 + hash2(hx, hy, 95) * 7.5,
};
const cls = (hx: number, hy: number) => (((hx % 3) + 3) % 3) + 3 * (((hy % 3) + 3) % 3);
const coralCache = new Map<number, Coral | null>();
export const coralCacheSize = () => coralCache.size;
function coralAt(hx: number, hy: number): Coral | null {
  const key = (hx + 32768) * 65536 + (hy + 32768);
  const hit = coralCache.get(key);
  if (hit !== undefined) return hit;
  if (coralCache.size > 60000) coralCache.clear();
  const g = coralGeo(hx, hy);
  let out: Coral | null = null;
  if (g) {
    const k = cls(hx, hy);
    let usedCol = 0, usedType = 0;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      if (!ox && !oy) continue;
      const nx = hx + ox, ny = hy + oy;
      if (cls(nx, ny) >= k) continue;
      const ng = coralGeo(nx, ny);
      if (!ng || Math.hypot(ng.x - g.x, ng.y - g.y) >= ng.R + g.R + 1) continue;
      const o = coralAt(nx, ny)!;
      usedCol |= 1 << o.col; usedType |= 1 << o.type;
    }
    let col = Math.floor(hash2(hx, hy, 103) * CORAL.length);
    for (let i = 0; i < CORAL.length && usedCol & (1 << col); i++) col = (col + 1) % CORAL.length;
    let type = Math.floor(hash2(hx, hy, 97) * CTYPES);
    for (let i = 0; i < CTYPES && usedType & (1 << type); i++) type = (type + 1) % CTYPES;
    out = { x: g.x, y: g.y, R: g.R, z: hash2(hx, hy, 96), type, col };
  }
  coralCache.set(key, out);
  return out;
}

export const reefShader: Shader = (wx, wy, inv, c) => {
  const n = fbm(wx / 40, wy / 40, 91, 2);
  const rip = 0.96 + 0.04 * Math.sin(wx * 0.32 + wy * 0.12 + 4 * n);
  let r = (216 + 16 * n) * rip, g = (208 + 14 * n) * rip, b = (176 + 10 * n) * rip;
  const gx = Math.floor(wx / RC), gy = Math.floor(wy / RC);
  let bestZ = -1, cr = 0, cg = 0, cb = 0, shadow = 0;
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const hx = gx + ox, hy = gy + oy;
    const geo = coralGeo(hx, hy);
    if (!geo) continue;
    const R = geo.R;
    const dx = wx - geo.x, dy = wy - geo.y, d = Math.hypot(dx, dy);
    if (d > R + 3) continue;
    const cor = coralAt(hx, hy)!;
    const z = cor.z, type = cor.type;
    const ang = Math.atan2(dy, dx);
    let edge = R, inside = false, l = 1, rim = type < 3;
    if (type === 0) {            // brain coral: lumpy dome with meandering grooves
      edge = R * (0.88 + 0.12 * vnoise(Math.cos(ang) * 2 + hx, Math.sin(ang) * 2 + hy, 98));
      inside = d < edge;
      if (inside && Math.sin((dx * 0.8 + dy * 0.5) * 1.5 + 5 * vnoise(wx / 6, wy / 6, 99)) > 0.45) l *= 0.74;
    } else if (type === 1) {     // branching coral: arms radiating from the base, brighter tips
      const k = 5 + Math.floor(hash2(hx, hy, 100) * 4);
      const arm = Math.abs(Math.sin(ang * k / 2 + hash2(hx, hy, 101) * 6 + d * 0.09));
      inside = d < R && (arm > 0.5 + 0.35 * (d / R) || d < R * 0.22);
      if (inside && d > R * 0.78) l *= 1.18;
    } else if (type === 2) {     // table coral: scalloped plate with growth rings
      edge = R * (0.9 + 0.1 * Math.sin(ang * 8 + hx));
      inside = d < edge;
      if (inside) l *= 0.9 + 0.12 * Math.sin(d * 1.5);
    } else if (type === 3) {     // finger clusters: packed little round tips
      if (d < R) {
        const F = 3.2, fx = Math.floor(wx / F), fy = Math.floor(wy / F);
        const fcx = (fx + 0.25 + 0.5 * hash2(fx, fy, 104)) * F, fcy = (fy + 0.25 + 0.5 * hash2(fx, fy, 105)) * F;
        const fr = 1.1 + hash2(fx, fy, 102) * 0.6;
        const q = Math.hypot(wx - fcx, wy - fcy);
        inside = q < fr;
        if (inside) l *= q < fr * 0.5 ? 1.15 : 0.92;
        else if (q < fr + 0.8) shadow = Math.max(shadow, 0.35);
      }
    } else {                     // tube coral: a bouquet of open tubes rising from a shared base
      if (d < R) {
        const N = 3 + Math.floor(hash2(hx, hy, 106) * 3), a0 = hash2(hx, hy, 107) * 6.283;
        let hit = -1, hq = 0, htr = 1;
        for (let i = 0; i <= N; i++) {       // i === N: the tallest tube, in the middle
          const ta = a0 + i * 6.283 / N + (hash2(hx + i, hy, 108) - 0.5) * 0.8;
          const td = i === N ? R * 0.08 : R * (0.45 + 0.12 * hash2(hx, hy + i, 109));
          const tr = R * (i === N ? 0.4 : 0.3 + 0.1 * hash2(hx - i, hy, 110));
          const q = Math.hypot(dx - Math.cos(ta) * td, dy - Math.sin(ta) * td);
          if (q < tr) { hit = i; hq = q; htr = tr; }
        }
        if (hit >= 0) {
          inside = true;
          const u = hq / htr;
          if (u < 0.42) l *= 0.4 + 0.25 * (u / 0.42);   // dark hollow opening
          else if (u < 0.62) l *= 1.22;                   // bright inner lip
          else if (u > 0.86) l *= 0.7;                    // outer wall
        } else if (d < R * 0.62) { inside = true; l *= 0.55; } // shaded base between the tubes
      }
    }
    if (inside) {
      if (z > bestZ) {
        bestZ = z;
        l *= 1.06 - (dx + dy) / R * 0.16;               // lit from the top-left
        if (rim && d > edge - 1.1 - inv) l *= 0.66;     // rim
        l = Math.round(l * 7) / 7;
        const col = CORAL[cor.col];
        // vivid: push away from grey so the colours survive the water tint
        const m = (col[0] + col[1] + col[2]) / 3, sat = 1.35;
        l *= 1.12;
        cr = (m + (col[0] - m) * sat) * l; cg = (m + (col[1] - m) * sat) * l; cb = (m + (col[2] - m) * sat) * l;
      }
    } else if (d < edge + 2.5) shadow = Math.max(shadow, 0.28);
  }
  if (bestZ >= 0) { c[0] = cr; c[1] = cg; c[2] = cb; return; }
  const sh = 1 - shadow;
  c[0] = r * sh; c[1] = g * sh; c[2] = b * sh * 1.02;
};

/**
 * Beach: warm golden sand just below the surface, combed into short diagonal ripples that all run
 * the same way (shaded lee side, lit crest), with a fine grain and the odd shell or starfish.
 */
export const beachShader: Shader = (wx, wy, _inv, c) => {
  const n = fbm(wx / 70, wy / 70, 61, 3);
  // wind-combed ripples, all running the same way (rising to the right), broken into short tapered dashes
  const CA = 0.89, SA = -0.45;                                 // ~ -27 degrees
  const along = wx * CA + wy * SA, across = -wx * SA + wy * CA;
  const SP = 10;                                                // spacing between ripple lines
  const li = Math.floor(across / SP);
  // gently wavy strokes: a short wobble plus a slow bend, different on every line
  const wav = across + 1.5 * Math.sin(along * 0.19 + li * 1.7) + 2.2 * Math.sin(along * 0.045 + li * 2.3);
  const line = Math.floor(wav / SP), f = wav / SP - line;
  const seg = vnoise(along / 16 + line * 3.1, line * 1.3, 63);  // dash mask along each line
  const th = Math.min(0.42, (seg - 0.42) * 1.1);              // dash thickness, tapering at both ends
  let l = 1 + 0.05 * (n - 0.5), tr = 1, tg = 1, tb = 1;
  if (th > 0 && f < th) { tr = 0.9; tg = 0.8; tb = 0.72; }      // shaded lee side, a deeper orange
  else if (th > 0 && f > 1 - th * 0.35) l *= 1.07;             // lit crest just above it
  const grain = hash2(Math.floor(wx), Math.floor(wy), 64);
  if (grain > 0.972 && tr === 1) { tr = 0.9; tg = 0.8; tb = 0.72; } else if (grain < 0.012) l *= 1.08; // scattered orange specks
  l = Math.round(l * 16) / 16;
  c[0] = Math.min(255, 262 * l * tr); c[1] = 182 * l * tg; c[2] = 108 * l * tb; // warm and saturated: it survives the water veil
  // shells and starfish: 2x the base size, sometimes up to 4x (cells are wide enough that even
  // the biggest never gets clipped by its cell border)
  const SC = 84;
  const sx = Math.floor(wx / SC), sy = Math.floor(wy / SC);
  if (hash2(sx, sy, 65) < 0.75) {
    const cx = (sx + 0.27 + 0.46 * hash2(sx, sy, 66)) * SC, cy = (sy + 0.27 + 0.46 * hash2(sx, sy, 67)) * SC;
    const dx = wx - cx, dy = wy - cy, d = Math.hypot(dx, dy);
    const k3 = hash2(sx, sy, 71);
    const sz = 2 + 2 * k3 * k3 * k3;                     // mostly ~2x, rarely up to 4x
    if (d > 6 * sz) return;
    const star = hash2(sx, sy, 68) < 0.45;
    if (star) {
      const a = Math.atan2(dy, dx) + hash2(sx, sy, 69) * 6.283;
      const arm = (1.2 + 3.4 * Math.pow(Math.abs(Math.cos(a * 2.5)), 3)) * sz;
      if (d < arm) {
        let k = d < 1.2 * sz ? 1.12 : dx + dy < 0 ? 1.04 : 0.86;
        if (d > arm - 0.9) k *= 0.78;                                     // rim
        else if (hash2(Math.floor(wx / 1.6), Math.floor(wy / 1.6), 72) > 0.8) k *= 1.16; // little bumps
        c[0] = 236 * k; c[1] = 108 * k; c[2] = 72 * k;
      } else if (d < arm + 0.6 + 0.3 * sz) { c[0] *= 0.86; c[1] *= 0.86; c[2] *= 0.88; }
    } else {
      const r = (2.2 + hash2(sx, sy, 70) * 1.4) * sz;
      if (d < r) {
        const ang = Math.atan2(dy, dx) + hash2(sx, sy, 73) * 6.283;
        const ridge = Math.sin(ang * (5 + Math.round(sz))) > 0.3 ? 0.9 : 1.04;
        let k = (dx + dy < 0 ? 1.06 : 0.94) * ridge;
        if (d > r - 0.9) k *= 0.8;                                        // rim
        else if (d < r * 0.22) k *= 0.9;                                  // hinge
        c[0] = 250 * k; c[1] = 232 * k; c[2] = 220 * k;
      } else if (d < r + 0.6 + 0.3 * sz) { c[0] *= 0.86; c[1] *= 0.86; c[2] *= 0.88; }
    }
  }
};

// ---------------------------------------------------------------- zen garden
/**
 * Karesansui under water: pale raked gravel with mossy stones. Around every stone the rake draws
 * concentric rings (they meet like ripples between close stones), straight furrows elsewhere.
 */
const ZS = 130;
/** a zen stone: lumpy outline (cheap trig, no noise) */
const zenEdge = (dx: number, dy: number, R: number, h1: number, h2: number) => {
  const a = Math.atan2(dy, dx);
  return Math.hypot(dx, dy) - R * (0.88 + 0.08 * Math.sin(3 * a + h1 * 6.28) + 0.06 * Math.sin(5 * a + h2 * 6.28));
};
export const zenShader: Shader = (wx, wy, inv, c) => {
  const gx = Math.floor(wx / ZS), gy = Math.floor(wy / ZS);
  // nearest group: its island edge (moss) and nearest stone
  let isl = 1e9, stone = 1e9, sdx = 0, sdy = 0, sR = 1, sh = 0, mossy = false;
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const hx = gx + ox, hy = gy + oy;
    if (hash2(hx, hy, 121) > 0.8) continue;
    const cx = (hx + 0.3 + 0.4 * hash2(hx, hy, 122)) * ZS, cy = (hy + 0.3 + 0.4 * hash2(hx, hy, 123)) * ZS;
    const n = 1 + Math.floor(hash2(hx, hy, 131) * 2.6);          // 1 to 3 stones
    const moss = hash2(hx, hy, 132) < 0.55;
    let groupE = 1e9;
    for (let i = 0; i < n; i++) {
      const R = (i === 0 ? 8 + hash2(hx, hy, 124) * 9 : 3.5 + hash2(hx + i, hy, 133) * 5);
      const a = hash2(hx, hy + i, 134) * 6.28, off = i === 0 ? 0 : 10 + hash2(hx - i, hy, 135) * 9;
      const dx = wx - (cx + Math.cos(a) * off), dy = (wy - (cy + Math.sin(a) * off)) * 1.15;
      const e = zenEdge(dx, dy, R, hash2(hx, hy, 136 + i), hash2(hx, hy, 140 + i));
      if (e < stone) { stone = e; sdx = dx; sdy = dy; sR = R; sh = hash2(hx + i, hy, 126); }
      groupE = Math.min(groupE, e);
    }
    const ge = moss ? groupE - (4 + hash2(hx, hy, 137) * 5) : groupE;
    if (ge < isl) { isl = ge; mossy = moss; }
  }
  if (stone < 0) {                      // a stone
    const nx = sdx / sR, ny = sdy / sR;
    let l = 0.96 - (nx + ny) * 0.24 + Math.min(1, -stone / sR) * 0.12;
    if (stone > -1.1 - inv) l *= 0.62;
    l = Math.round(l * 6) / 6;
    const tone = 0.88 + 0.22 * sh;
    const lichen = vnoise(wx / 3, wy / 3, 127) > 0.68 && ny < 0.2 && stone < -1.5;
    if (lichen) { c[0] = 112 * l; c[1] = 140 * l; c[2] = 84 * l; } else { c[0] = 126 * tone * l; c[1] = 123 * tone * l; c[2] = 116 * tone * l; }
    return;
  }
  if (isl < 0 && mossy) {               // moss island: soft cushions, darker hollows
    const m = vnoise(wx / 2.5, wy / 2.5, 138);
    let l = 0.92 + 0.18 * m;
    if (stone < 2) l *= 0.75;                   // shadow at the foot of the stones
    if (isl > -1.2) l *= 0.82;                  // island rim
    l = Math.round(l * 8) / 8;
    c[0] = 92 * l; c[1] = 128 * l; c[2] = 66 * l;
    return;
  }
  const ph = isl < 30 ? isl / 4.2 : wy / 4.2;  // rings around the groups, straight furrows elsewhere
  const f = ph - Math.floor(ph);
  let l = f < 0.32 ? 0.8 : f < 0.5 ? 1.07 : 1;
  if (isl < 2.5) l *= 0.8;                     // contact shadow
  const gr = hash2(Math.floor(wx), Math.floor(wy), 129);
  if (gr > 0.93) l *= 0.92; else if (gr < 0.04) l *= 1.05;
  l *= 0.96 + 0.08 * fbm(wx / 160, wy / 160, 130, 2);
  c[0] = 218 * l; c[1] = 214 * l; c[2] = 202 * l;
};

// ---------------------------------------------------------------- sunken cherry trees
/**
 * Old cherry trees standing in the water: gnarled trunks with furrowed bark and long winding roots
 * over a warm loam with mossy patches (their petals are drawn live, by season).
 */
export const SAKURA_CELL = 170;
export function sakuraTree(hx: number, hy: number) {
  if (hash2(hx, hy, 142) > 0.75) return null;
  return { x: (hx + 0.3 + 0.4 * hash2(hx, hy, 143)) * SAKURA_CELL, y: (hy + 0.3 + 0.4 * hash2(hx, hy, 144)) * SAKURA_CELL, r: 8 + hash2(hx, hy, 145) * 7, seed: hash2(hx, hy, 150) };
}
export const sakuraShader: Shader = (wx, wy, inv, c) => {
  const n = fbm(wx / 60, wy / 60, 140, 3);
  let r = 98, g = 72, b = 66, l = 0.9 + 0.2 * n;            // deep warm loam: the petals glow on it
  const m = fbm(wx / 30 + 5, wy / 30, 141, 2);
  if (m > 0.7) { r = 104; g = 112; b = 80; }                // moss
  const gx = Math.floor(wx / SAKURA_CELL), gy = Math.floor(wy / SAKURA_CELL);
  let rootL = 0, barkL = 0, shadow = 0;
  for (let oy = -1; oy <= 1 && !barkL; oy++) for (let ox = -1; ox <= 1; ox++) {
    const hx = gx + ox, hy = gy + oy;
    const t = sakuraTree(hx, hy);
    if (!t) continue;
    const dx = wx - t.x, dy = wy - t.y, d = Math.hypot(dx, dy), Rt = t.r;
    if (d > Rt * 6.6) continue;
    const ang = Math.atan2(dy, dx);
    const edge = Rt * (0.86 + 0.22 * vnoise(Math.cos(ang) * 2 + hx * 5, Math.sin(ang) * 2 + hy * 5, 146));
    if (d < edge) {                                         // trunk: furrowed bark, lit from the top-left
      let tl = 0.98 - (dx + dy) / edge * 0.2;
      if (Math.sin(ang * 13 + d * 0.35 + hx) > 0.55) tl *= 0.78;
      if (d > edge - 1.2 - inv) tl *= 0.62;
      barkL = tl; break;
    }
    const N = 4 + Math.floor(hash2(hx, hy, 147) * 3), base = hash2(hx, hy, 148) * 6.283, step = 6.283 / N;
    const Lmax = Rt * (4.2 + 2.6 * hash2(hx, hy, 149));
    if (d >= Lmax) continue;
    const i0 = Math.round((ang - base) / step);
    for (let j = -1; j <= 1; j++) {
      const ii = i0 + j;
      const L = Lmax * (0.6 + 0.4 * hash2(hx + ii, hy, 152));
      if (d >= L) continue;
      // main root: winds more and more as it goes, thick at the trunk, tapering to a point
      const ra = base + ii * step + (0.55 * Math.sin(d * 0.05 + ii * 2.1 + hx) + 0.25 * Math.sin(d * 0.13 + ii)) * (d / L);
      let da = ang - ra; da = Math.atan2(Math.sin(da), Math.cos(da));
      const lat = d * Math.abs(da), w = Rt * 0.62 * Math.pow(1 - d / L, 0.8) + 0.7;
      if (lat < w) { const ac = lat / w; rootL = Math.max(rootL, (1.1 - 0.45 * ac * ac) * (da < 0 ? 1.05 : 0.9)); continue; }
      if (lat < w + 1.6) shadow = Math.max(shadow, 0.28);
      // a side root branching off halfway
      const bs = L * 0.4;
      if (d > bs && d < L * 0.95) {
        const side = hash2(hx, ii, 153) < 0.5 ? -1 : 1;
        const rb = ra + side * 0.5 * ((d - bs) / (L * 0.55));
        let db = ang - rb; db = Math.atan2(Math.sin(db), Math.cos(db));
        const lb = d * Math.abs(db), wb = Rt * 0.25 * (1 - (d - bs) / (L * 0.6)) + 0.5;
        if (lb < wb) rootL = Math.max(rootL, (1.05 - 0.4 * (lb / wb) ** 2) * (db < 0 ? 1.05 : 0.9));
        else if (lb < wb + 1.2) shadow = Math.max(shadow, 0.22);
      }
    }
  }
  if (barkL) { const q = Math.round(barkL * 7) / 7; c[0] = 88 * q; c[1] = 64 * q; c[2] = 56 * q; return; }
  if (rootL) { const q = Math.round(rootL * 7) / 7; c[0] = 124 * q; c[1] = 92 * q; c[2] = 72 * q; return; }
  const gr = hash2(Math.floor(wx), Math.floor(wy), 151);
  if (gr > 0.94) l *= 0.9; else if (gr < 0.03) l *= 1.08;
  l *= 1 - shadow;
  c[0] = r * l; c[1] = g * l; c[2] = b * l;
};

// ---------------------------------------------------------------- kelp forest
/** Kelp anchors (holdfasts), shared by the floor and the swaying kelp drawn over it. */
export const KC = 34;
export function kelpAnchor(hx: number, hy: number) {
  if (hash2(hx, hy, 160) > 0.5) return null;
  return { x: (hx + 0.2 + 0.6 * hash2(hx, hy, 161)) * KC, y: (hy + 0.2 + 0.6 * hash2(hx, hy, 162)) * KC, len: 70 + hash2(hx, hy, 163) * 90, seed: hash2(hx, hy, 164) };
}
/** Rocky green-brown floor of a kelp forest: boulders, pale sand channels and tangled holdfasts. */
export const kelpShader: Shader = (wx, wy, inv, c) => {
  const n = fbm(wx / 50, wy / 50, 165, 3);
  let r = 64, g = 84, b = 70, l = 0.86 + 0.26 * n;
  const sch = fbm(wx / 140, wy / 140, 166, 2);
  if (sch > 0.6) { const t = smoothstep(0.6, 0.66, sch); r += 86 * t; g += 58 * t; b += 40 * t; }
  // boulders
  const RS = 56, rx = Math.floor(wx / RS), ry = Math.floor(wy / RS);
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const hx = rx + ox, hy = ry + oy;
    if (hash2(hx, hy, 168) > 0.42) continue;
    const cx = (hx + 0.25 + 0.5 * hash2(hx, hy, 169)) * RS, cy = (hy + 0.25 + 0.5 * hash2(hx, hy, 170)) * RS;
    const R = 7 + hash2(hx, hy, 171) * 10, dx = wx - cx, dy = wy - cy, d = Math.hypot(dx, dy);
    const a = Math.atan2(dy, dx), e = R * (0.82 + 0.3 * vnoise(Math.cos(a) * 2 + hx, Math.sin(a) * 2 + hy, 172));
    if (d < e) {
      let q = 0.9 - (dx + dy) / e * 0.26 + (1 - d / e) * 0.1;
      if (d > e - 1.2 - inv) q *= 0.6;
      q = Math.round(q * 6) / 6;
      const algae = vnoise(wx / 5, wy / 5, 173) > 0.55;
      c[0] = (algae ? 70 : 104) * q; c[1] = (algae ? 104 : 108) * q; c[2] = (algae ? 64 : 100) * q;
      return;
    } else if (d < e + 3) l *= 0.8;
  }
  // holdfasts: tangled brown roots where each kelp is anchored
  const gx = Math.floor(wx / KC), gy = Math.floor(wy / KC);
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const k = kelpAnchor(gx + ox, gy + oy);
    if (!k) continue;
    const d = Math.hypot(wx - k.x, wy - k.y);
    if (d < 4.6 && hash2(Math.floor(wx), Math.floor(wy), 167) > 0.3) {
      const q = 1.08 - d / 9;
      c[0] = 104 * q; c[1] = 80 * q; c[2] = 46 * q; return;
    } else if (d < 6.5) l *= 0.82;
  }
  const gr = hash2(Math.floor(wx), Math.floor(wy), 174);
  if (gr > 0.94) l *= 0.88; else if (gr < 0.03) l *= 1.1;
  c[0] = r * l; c[1] = g * l; c[2] = b * l;
};

// ---------------------------------------------------------------- lotus garden
/** Soft olive mud under the lotus: darker pockets, clumps of rising stalks and fallen leaf scraps. */
export const lotusShader: Shader = (wx, wy, _inv, c) => {
  const n = fbm(wx / 70, wy / 70, 175, 3), m = fbm(wx / 22, wy / 22, 176, 2);
  let r = 106, g = 104, b = 72, l = 0.9 + 0.2 * n;
  if (m < 0.38) { r = 88; g = 86; b = 60; }
  // clumps of stalks rising to the leaves
  const S = 9, sx = Math.floor(wx / S), sy = Math.floor(wy / S);
  if (fbm(sx * S / 120, sy * S / 120, 177, 2) > 0.48 && hash2(sx, sy, 178) < 0.5) {
    const cx = (sx + 0.3 + 0.4 * hash2(sx, sy, 179)) * S, cy = (sy + 0.3 + 0.4 * hash2(sx, sy, 180)) * S;
    const d = Math.hypot(wx - cx, wy - cy);
    if (d < 1.4) { const q = d < 0.7 ? 1.15 : 0.95; c[0] = 64 * q; c[1] = 96 * q; c[2] = 52 * q; return; }
    if (d < 2.4) l *= 0.82;
  }
  // fallen leaf scraps
  const F = 30, fx = Math.floor(wx / F), fy = Math.floor(wy / F);
  if (hash2(fx, fy, 181) < 0.35) {
    const cx = (fx + 0.2 + 0.6 * hash2(fx, fy, 182)) * F, cy = (fy + 0.2 + 0.6 * hash2(fx, fy, 183)) * F;
    const a = hash2(fx, fy, 184) * 3.14, ca = Math.cos(a), sa = Math.sin(a);
    const dx = wx - cx, dy = wy - cy, u = (dx * ca + dy * sa) / 4.2, v = (-dx * sa + dy * ca) / 2;
    const q = u * u + v * v;
    if (q < 1) { const k = q > 0.6 ? 0.8 : 1; c[0] = 132 * k; c[1] = 100 * k; c[2] = 58 * k; return; }
  }
  const gr = hash2(Math.floor(wx), Math.floor(wy), 185);
  if (gr > 0.95) l *= 0.9; else if (gr < 0.03) l *= 1.08;
  c[0] = r * l; c[1] = g * l; c[2] = b * l;
};

export const SHADERS: Partial<Record<BiomeId, Shader>> = {
  deep: deepShader, stream: streamShader, temple: templeShader, ruins: ruinsShader, bamboo: bambooShader, reef: reefShader, beach: beachShader,
  zen: zenShader, sakura: sakuraShader, kelp: kelpShader, lotus: lotusShader,
};
