import { fbm, hash2, smoothstep, vnoise } from '../../core/math';

export const BIOMES = ['garden', 'stream', 'temple', 'ruins', 'bamboo', 'deep', 'reef', 'beach'] as const;
export type BiomeId = (typeof BIOMES)[number];
export type BiomeW = Record<BiomeId, number>;

/** Lily pad density (none over the beach and the deep biomes), rarity luck and plant height per biome. */
export const PAD_MUL: BiomeW = { garden: 1, stream: 0, temple: 1.3, ruins: 0.55, bamboo: 0.5, deep: 0, reef: 0, beach: 0 };
export const LUCK_MUL: BiomeW = { garden: 1, stream: 1.1, temple: 1.25, ruins: 1.6, bamboo: 1.1, deep: 1.35, reef: 1.4, beach: 1.05 };

const out: BiomeW = { garden: 1, stream: 0, temple: 0, ruins: 0, bamboo: 0, deep: 0, reef: 0, beach: 0 };

/**
 * Smooth biome weights at a world position (they sum to 1).
 * Large noise fields carve regions; a ridged noise line draws streams across them.
 * The area around the start is always a calm koi garden.
 * `floor`: weights for drawing the floor. Streams are a current flowing *over* the floor, so they
 * don't take any share there: the other biomes keep their full weights (they sum to 1 without the
 * stream) and `o.stream` holds the raw current strength, used as an overlay.
 */
export function biomeAt(x: number, y: number, o: BiomeW = out, floor = false): BiomeW {
  const depth = fbm(x / 1700, y / 1700, 101, 2);
  const style = fbm(x / 2300 + 50, y / 2300, 202, 2);
  const riv = Math.abs(fbm(x / 1200, y / 1200, 303, 2) - 0.5);
  const home = smoothstep(500, 950, Math.hypot(x, y));
  let deep = smoothstep(0.4, 0.32, depth) * home;
  let temple = smoothstep(0.6, 0.67, style) * (1 - deep) * home;
  let ruins = smoothstep(0.4, 0.33, style) * smoothstep(0.58, 0.48, depth) * (1 - deep) * home;
  let bamboo = smoothstep(0.57, 0.65, depth) * smoothstep(0.42, 0.47, style) * smoothstep(0.6, 0.55, style) * (1 - temple) * home;
  // coral reefs: their own large patches of the pond, taking over whatever was there
  const reefN = fbm(x / 1500 - 70, y / 1500 + 30, 404, 2);
  let reef = smoothstep(0.6, 0.67, reefN) * (1 - deep) * home;
  // beaches: shallow sandy flats, only where the lake is far from deep
  const beachN = fbm(x / 1600 + 90, y / 1600 - 40, 505, 2);
  let beach = smoothstep(0.6, 0.67, beachN) * smoothstep(0.45, 0.55, depth) * (1 - reef) * home;
  const streamW = smoothstep(0.03, 0.017, riv) * (1 - deep) * home;
  const stream = floor ? 0 : streamW;
  const k = 1 - stream;
  deep *= k; reef *= k; beach *= k;
  const kr = k * (1 - reef) * (1 - beach);
  temple *= kr; ruins *= kr; bamboo *= kr;
  const garden = Math.max(0, 1 - deep - temple - ruins - bamboo - stream - reef - beach);
  const sum = garden + deep + temple + ruins + bamboo + stream + reef + beach || 1;
  o.garden = garden / sum; o.stream = stream / sum; o.temple = temple / sum;
  o.ruins = ruins / sum; o.bamboo = bamboo / sum; o.deep = deep / sum; o.reef = reef / sum; o.beach = beach / sum;
  if (floor) o.stream = streamW;
  return o;
}

export function dominant(w: BiomeW): BiomeId {
  let best: BiomeId = 'garden', v = -1;
  for (const b of BIOMES) if (w[b] > v) { v = w[b]; best = b; }
  return best;
}

export const weighted = (w: BiomeW, table: BiomeW) => BIOMES.reduce((a, b) => a + w[b] * table[b], 0);

/** Stream flow direction (along the ridge line of the river noise) as a unit vector. */
export function streamFlow(x: number, y: number): [number, number] {
  const e = 6;
  const f = (a: number, b: number) => fbm(a / 1200, b / 1200, 303, 2);
  const gx = f(x + e, y) - f(x - e, y), gy = f(x, y + e) - f(x, y - e);
  const l = Math.hypot(gx, gy) || 1;
  // perpendicular to the gradient; orientation flips by side, keep one consistent direction
  return [-gy / l, gx / l];
}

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

export const SHADERS: Partial<Record<BiomeId, Shader>> = {
  deep: deepShader, stream: streamShader, temple: templeShader, ruins: ruinsShader, bamboo: bambooShader, reef: reefShader, beach: beachShader,
};
