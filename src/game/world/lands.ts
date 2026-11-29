import { fbm, hash2, mix, smoothstep, vnoise, type RGB } from '../../core/math';
import type { Shader } from './biomes';

// Floors of the later biomes, and the fixed features they share with the live decor
// (vents, crystal clusters, village buildings...). Every feature is a pure function of its grid
// cell, so the floor workers and the main thread always agree on where things are.

const TAU = Math.PI * 2;

// ================================================================ hot springs
export const VENT_CELL = 74;
/** a hot spring vent (shared by the floor and the steam / bubbles) */
export function onsenVent(hx: number, hy: number) {
  if (hash2(hx, hy, 301) > 0.55) return null;
  return { x: (hx + 0.25 + 0.5 * hash2(hx, hy, 302)) * VENT_CELL, y: (hy + 0.25 + 0.5 * hash2(hx, hy, 303)) * VENT_CELL, r: 3 + hash2(hx, hy, 304) * 3, seed: hash2(hx, hy, 305) };
}
const SINTER: RGB[] = [[240, 234, 206], [234, 212, 156], [224, 180, 104], [208, 144, 84], [170, 116, 82]];
/**
 * Volcanic floor: dark cracked basalt with rusty stains; around every vent, terraces of mineral
 * crust in bands of cream, ochre and orange, and the vent itself, a pale glowing turquoise.
 */
export const onsenShader: Shader = (wx, wy, _inv, c) => {
  const n = fbm(wx / 40, wy / 40, 306, 3);
  let r = 74, g = 68, b = 66, l = 0.84 + 0.3 * n;
  const stain = fbm(wx / 90 + 3, wy / 90, 307, 2);
  if (stain > 0.6) { const t = smoothstep(0.6, 0.72, stain); r += 64 * t; g += 18 * t; b -= 8 * t; }
  if (Math.abs(vnoise(wx / 14, wy / 14, 308) - 0.5) < 0.035) l *= 0.7;          // cracks
  const gr = hash2(Math.floor(wx), Math.floor(wy), 309);
  if (gr > 0.95) l *= 1.15; else if (gr < 0.04) l *= 0.85;
  const gx = Math.floor(wx / VENT_CELL), gy = Math.floor(wy / VENT_CELL);
  let bd = 1e9, vr = 1;
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const v = onsenVent(gx + ox, gy + oy);
    if (!v) continue;
    const an = Math.atan2(wy - v.y, wx - v.x);
    const wob = 1 + 0.1 * Math.sin(an * 2 + v.seed * 9) + 0.06 * Math.sin(an * 3 + v.seed * 4) + 0.05 * (vnoise(wx / 5, wy / 5, 311) - 0.5);
    const d = Math.hypot(wx - v.x, wy - v.y) / wob;
    if (d - v.r < bd - vr) { bd = d; vr = v.r; }
  }
  const rock: RGB = [r * l, g * l, b * l];
  if (bd < vr) {
    const t = bd / vr;
    const col = mix([238, 252, 246], [110, 210, 204], t * t);
    c[0] = col[0]; c[1] = col[1]; c[2] = col[2];
    return;
  }
  const ring = bd - vr;
  if (ring < 18) {
    const k = Math.min(4, Math.max(0, Math.floor(ring / 18 * 5 + 0.8 * (vnoise(wx / 6, wy / 6, 310) - 0.5))));
    const f = ring / 2.3 - Math.floor(ring / 2.3);
    const tl = f < 0.22 ? 0.84 : 1.02;                                            // terrace steps
    const s = SINTER[k];
    const col = mix([s[0] * tl, s[1] * tl, s[2] * tl], rock, smoothstep(11, 18, ring));
    c[0] = col[0]; c[1] = col[1]; c[2] = col[2];
    return;
  }
  c[0] = rock[0]; c[1] = rock[1]; c[2] = rock[2];
};

// ================================================================ crystal cave
export const CRYSTAL_CELL = 64;
export const CRYSTAL_COLS: RGB[] = [[120, 224, 255], [196, 146, 255], [255, 150, 222], [140, 255, 214], [255, 214, 140]];
/** a cluster of crystals (shared by the floor and their glow) */
export function crystalCluster(hx: number, hy: number) {
  if (hash2(hx, hy, 320) > 0.62) return null;
  return {
    x: (hx + 0.25 + 0.5 * hash2(hx, hy, 322)) * CRYSTAL_CELL, y: (hy + 0.25 + 0.5 * hash2(hx, hy, 323)) * CRYSTAL_CELL,
    n: 3 + Math.floor(hash2(hx, hy, 324) * 4), col: Math.floor(hash2(hx, hy, 325) * CRYSTAL_COLS.length),
    rot: hash2(hx, hy, 326) * TAU, seed: hash2(hx, hy, 327),
  };
}
/**
 * Cave floor: blue-black rock glinting with mica, and clusters of crystals seen from above:
 * long hexagonal prisms fanning out from a base, two-toned facets, bright pointed tips.
 */
export const crystalShader: Shader = (wx, wy, _inv, c) => {
  const n = fbm(wx / 36, wy / 36, 321, 3);
  let l = 0.78 + 0.42 * n;
  if (hash2(Math.floor(wx), Math.floor(wy), 328) > 0.987) l *= 2.2;                // mica glints
  let r = 34 * l, g = 36 * l, b = 56 * l;
  const gx = Math.floor(wx / CRYSTAL_CELL), gy = Math.floor(wy / CRYSTAL_CELL);
  let glow = 0, gc: RGB = [0, 0, 0], hit: RGB | null = null;
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const k = crystalCluster(gx + ox, gy + oy);
    if (!k) continue;
    const dx = wx - k.x, dy = wy - k.y, d = Math.hypot(dx, dy);
    if (d > 32) continue;
    const col = CRYSTAL_COLS[k.col];
    const gl = Math.pow(1 - d / 32, 2) * 0.45;
    if (gl > glow) { glow = gl; gc = col; }
    for (let i = 0; i < k.n; i++) {
      const a = k.rot + i * TAU / k.n + (hash2(gx + ox, gy + oy + i, 329) - 0.5) * 0.9;
      const L = 9 + hash2(gx + ox + i, gy + oy, 330) * 13, W = 2 + hash2(gx + ox, gy + oy - i, 331) * 2.2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const u = dx * ca + dy * sa, w = -dx * sa + dy * ca;
      if (u < 0 || u > L) continue;
      const taper = u > L * 0.68 ? (L - u) / (L * 0.32) : 1, half = W * taper;
      if (Math.abs(w) > half) continue;
      let s = w > 0 ? 1.18 : 0.8;                       // two facets
      if (Math.abs(w) > half - 0.8) s = 0.55;           // dark edges
      else if (u > L * 0.82) s = 1.45;                  // bright tip
      else if (Math.abs(w) < 0.5) s *= 1.12;            // central ridge
      if (u < 2) s *= 0.7;                              // root, in the rock
      hit = [Math.min(255, col[0] * s), Math.min(255, col[1] * s), Math.min(255, col[2] * s)];
    }
    if (!hit && d < 4.5) { r *= 0.6; g *= 0.6; b *= 0.65; }  // the rocky base of the cluster
  }
  if (hit) { c[0] = hit[0]; c[1] = hit[1]; c[2] = hit[2]; return; }
  // the crystals light the rock around them
  c[0] = r + (gc[0] - r) * glow; c[1] = g + (gc[1] - g) * glow; c[2] = b + (gc[2] - b) * glow;
};

// ================================================================ sunken village
export const VILLAGE_CELL = 92;
/** 0 house, 1 pagoda, 2 pair of stone lanterns, 3 red bridge, 4 small shrine */
export function villageBuilding(hx: number, hy: number) {
  if (hash2(hx, hy, 340) > 0.88) return null;
  const type = Math.floor(hash2(hx, hy, 341) * 5);
  return {
    x: (hx + 0.38 + 0.24 * hash2(hx, hy, 342)) * VILLAGE_CELL, y: (hy + 0.38 + 0.24 * hash2(hx, hy, 343)) * VILLAGE_CELL,
    type, turn: hash2(hx, hy, 344) < 0.5, seed: hash2(hx, hy, 345),
  };
}
/** world positions of the stone lanterns of a building (they glow at night) */
export function villageLanterns(b: NonNullable<ReturnType<typeof villageBuilding>>): { x: number; y: number }[] {
  if (b.type === 2) return b.turn ? [{ x: b.x, y: b.y - 11 }, { x: b.x, y: b.y + 11 }] : [{ x: b.x - 11, y: b.y }, { x: b.x + 11, y: b.y }];
  if (b.type === 4) return [{ x: b.x + (b.turn ? 14 : 0), y: b.y + (b.turn ? 0 : 14) }];
  return [];
}

/** a hip roof seen from above: four slopes, rows of tiles, a ridge, dark eaves */
function hipRoof(u: number, v: number, hw: number, hh: number, tile: RGB, c: number[]) {
  const du = hw - Math.abs(u), dv = hh - Math.abs(v); // distance to the eaves
  if (du < 0 || dv < 0) return false;
  const along = du < dv ? du : dv;
  let s: number;
  if (du < dv) s = u < 0 ? 1.12 : 0.86; else s = v < 0 ? 1.2 : 0.78;    // lit from the top-left
  if (along < 1.1) s *= 0.62;                                           // eaves
  else if ((Math.floor(along) % 3) === 0) s *= 0.88;                     // tile rows
  if (Math.abs(du - dv) < 0.7 && along > 1) s *= 0.75;                   // hip ridges
  c[0] = tile[0] * s; c[1] = tile[1] * s; c[2] = tile[2] * s;
  return true;
}

/**
 * A drowned village: silt and old stone paving, tiled roofs of houses and pagodas, pairs of
 * stone lanterns, little shrines and red lacquered bridges, softened by algae.
 */
export const villageShader: Shader = (wx, wy, _inv, c) => {
  const n = fbm(wx / 50, wy / 50, 346, 3);
  let r = 92, g = 100, b = 88, l = 0.88 + 0.24 * n;
  // paving in the lanes
  if (fbm(wx / 220, wy / 220, 347, 2) > 0.5) {
    const S = 8, sx = Math.floor(wx / S), sy = Math.floor(wy / S + (sx % 2) * 0.5);
    const fx = wx / S - Math.floor(wx / S), fy = (wy / S + (sx % 2) * 0.5) - sy;
    const t = 0.88 + 0.22 * hash2(sx, sy, 348);
    r = 132 * t; g = 130 * t; b = 120 * t;
    if (fx < 0.12 || fy < 0.12) l *= 0.72;
    if (vnoise(wx / 7, wy / 7, 349) > 0.62) { r *= 0.8; g *= 0.95; b *= 0.75; }   // algae
  }
  const gx = Math.floor(wx / VILLAGE_CELL), gy = Math.floor(wy / VILLAGE_CELL);
  let shadow = 0;
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const bd = villageBuilding(gx + ox, gy + oy);
    if (!bd) continue;
    let u = wx - bd.x, v = wy - bd.y;
    if (bd.turn) { const t = u; u = v; v = -t; }
    if (Math.abs(u) > 40 || Math.abs(v) > 40) continue;
    const algae = vnoise(wx / 4, wy / 4, 350) > 0.66 ? 0.82 : 1;
    if (bd.type === 0) {                               // house: long hip roof of blue-grey tiles
      const hw = 22 + bd.seed * 8, hh = 14 + bd.seed * 4;
      if (hipRoof(u, v, hw, hh, bd.seed < 0.5 ? [76, 90, 112] : [120, 86, 66], c)) { c[1] *= algae < 1 ? 1.08 : 1; c[0] *= algae; c[2] *= algae; return; }
      if (Math.abs(u) < hw + 3 && Math.abs(v) < hh + 3) shadow = 0.3;
    } else if (bd.type === 1) {                        // pagoda: three tiers and a bronze finial
      const m = Math.max(Math.abs(u), Math.abs(v));
      if (m < 2) { c[0] = 156; c[1] = 146; c[2] = 82; return; }
      for (const [half, tone] of [[9, 1.12], [15, 0.92], [21, 1]] as const) {
        if (m < half && hipRoof(u, v, half, half, [90 * tone, 84 * tone, 104 * tone], c)) { c[0] *= algae; c[2] *= algae; return; }
      }
      if (m < 24) shadow = 0.3;
    } else if (bd.type === 2 || bd.type === 4) {       // stone lanterns (and the shrine's one)
      if (bd.type === 4) {                             // small shrine: a little red-roofed hall
        if (hipRoof(u, v, 9, 7, [150, 62, 50], c)) return;
        if (Math.abs(u) < 11 && Math.abs(v) < 9) shadow = 0.3;
      }
      for (const p of villageLanterns(bd)) {
        const lu = wx - p.x, lv = wy - p.y;
        if (Math.abs(lu) < 3.5 && Math.abs(lv) < 3.5) {
          if (hipRoof(lu, lv, 3.5, 3.5, [138, 136, 128], c)) {
            if (Math.hypot(lu, lv) < 1.2) { c[0] = 160; c[1] = 158; c[2] = 150; }  // knob on top
            return;
          }
        }
        if (Math.abs(lu) < 5 && Math.abs(lv) < 5) shadow = 0.32;
      }
    } else {                                           // red lacquered bridge
      const hl = 26, hwid = 5.5;
      if (Math.abs(u) < hl && Math.abs(v) < hwid) {
        const arch = 1 + 0.12 * Math.cos(u / hl * Math.PI / 2);   // lighter at the top of the arch
        let s = arch;
        if (Math.abs(v) > hwid - 1.2) s *= (Math.floor((u + hl) / 7) % 2 === 0 && Math.abs(v) > hwid - 0.6) ? 0.5 : 0.72; // railings and posts
        else if ((Math.floor(u + hl) % 3) === 0) s *= 0.84;          // planks
        c[0] = 214 * s * algae; c[1] = 58 * s; c[2] = 42 * s * algae;
        return;
      }
      if (Math.abs(u) < hl + 1 && Math.abs(v) < hwid + 2.5) shadow = 0.3;
    }
  }
  l *= 1 - shadow;
  c[0] = r * l; c[1] = g * l; c[2] = b * l;
};

// ================================================================ mangrove
export const MANGROVE_CELL = 86;
export function mangroveTree(hx: number, hy: number) {
  if (hash2(hx, hy, 360) > 0.72) return null;
  return { x: (hx + 0.25 + 0.5 * hash2(hx, hy, 361)) * MANGROVE_CELL, y: (hy + 0.25 + 0.5 * hash2(hx, hy, 362)) * MANGROVE_CELL, r: 5 + hash2(hx, hy, 363) * 4, seed: hash2(hx, hy, 364) };
}
/**
 * Mangrove: golden-brown mud under amber water, every tree standing on a tangle of arching prop
 * roots (thick at the trunk, thinning as they plunge into the mud, crossing their neighbours'),
 * with breathing roots poking up from the mud and fallen leaves.
 */
export const mangroveShader: Shader = (wx, wy, inv, c) => {
  const n = fbm(wx / 44, wy / 44, 365, 3);
  const r = 156, g = 126, b = 74;
  let l = 0.86 + 0.26 * n;
  if (fbm(wx / 18, wy / 18, 366, 2) > 0.6) l *= 1.08;                          // wet sheen
  const gx = Math.floor(wx / MANGROVE_CELL), gy = Math.floor(wy / MANGROVE_CELL);
  let rootL = 0, near = 1e9, shadow = 0;
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const hx = gx + ox, hy = gy + oy;
    const t = mangroveTree(hx, hy);
    if (!t) continue;
    const dx = wx - t.x, dy = wy - t.y, d = Math.hypot(dx, dy);
    near = Math.min(near, d);
    if (d < t.r) {                                                          // the trunk
      let tl = 0.95 - (dx + dy) / t.r * 0.2;
      if (d > t.r - 1 - inv) tl *= 0.6;
      c[0] = 92 * tl; c[1] = 70 * tl; c[2] = 52 * tl;
      return;
    }
    const N = 6 + Math.floor(t.seed * 4), L = 40 + t.seed * 22;
    if (d > L + 2) continue;
    const ang = Math.atan2(dy, dx);
    for (let i = 0; i < N; i++) {
      const Li = L * (0.65 + 0.35 * hash2(hx + i, hy, 367));
      if (d > Li + 2.5) continue;
      // each prop root arches out sideways: a strong, steady bend
      const bend = (hash2(hx, hy + i, 368) < 0.5 ? -1 : 1) * (0.5 + 0.5 * hash2(hx - i, hy, 375));
      const ra = t.seed * 6.28 + i * 6.283 / N + bend * Math.pow(Math.min(d, Li) / Li, 1.4);
      let da = ang - ra; da = Math.atan2(Math.sin(da), Math.cos(da));
      const lat = d * Math.abs(da);
      if (d <= Li) {
        const w = 1.5 + 1.2 * (1 - d / Li);
        // lit along its top, a highlight where the arch is highest (a third of the way)
        if (lat < w) rootL = Math.max(rootL, (da < 0 ? 1.1 : 0.84) * (1.02 - 0.3 * (lat / w)) * (1 + 0.14 * Math.exp(-Math.pow((d / Li - 0.35) * 5, 2))));
        else if (lat < w + 1.3) shadow = Math.max(shadow, 0.22);
      }
      if (Math.abs(d - Li) < 2.6 && lat < 3) shadow = Math.max(shadow, 0.32);      // where it plunges into the mud
    }
  }
  if (rootL) { const q = Math.round(rootL * 6) / 6; c[0] = 128 * q; c[1] = 96 * q; c[2] = 62 * q; return; }
  // breathing roots poking out of the mud near the trees
  if (near < 60) {
    const S = 5, sx = Math.floor(wx / S), sy = Math.floor(wy / S);
    if (hash2(sx, sy, 369) < 0.3 * (1 - near / 60)) {
      const px = (sx + 0.5) * S, py = (sy + 0.5) * S, d = Math.hypot(wx - px, wy - py);
      if (d < 0.9) { c[0] = 150; c[1] = 126; c[2] = 86; return; }
      if (d < 1.8) l *= 0.78;
    }
  }
  // fallen leaves
  const F = 16, fx = Math.floor(wx / F), fy = Math.floor(wy / F);
  if (hash2(fx, fy, 370) < 0.3) {
    const cx = (fx + 0.2 + 0.6 * hash2(fx, fy, 371)) * F, cy = (fy + 0.2 + 0.6 * hash2(fx, fy, 372)) * F;
    const a = hash2(fx, fy, 373) * 3.14, ca = Math.cos(a), sa = Math.sin(a);
    const u = ((wx - cx) * ca + (wy - cy) * sa) / 2.6, v = (-(wx - cx) * sa + (wy - cy) * ca) / 1.2;
    if (u * u + v * v < 1) { const y = hash2(fx, fy, 374) < 0.5; c[0] = y ? 176 : 120; c[1] = y ? 150 : 128; c[2] = y ? 60 : 56; return; }
  }
  l *= 1 - shadow;
  c[0] = r * l; c[1] = g * l; c[2] = b * l;
};

// ================================================================ frozen lake (a clear mountain lake out of winter)
/**
 * Clear, cold lake: a bed of rounded pebbles in pale blue-grey, white and slate, fine sand between
 * them (in winter the ice is laid over it, live).
 */
export const frostShader: Shader = (wx, wy, inv, c) => {
  const n = fbm(wx / 60, wy / 60, 380, 2);
  const r = 186, g = 192, b = 190;
  let l = 0.9 + 0.18 * n;
  const S = 9, sx = Math.floor(wx / S), sy = Math.floor(wy / S);
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const hx = sx + ox, hy = sy + oy;
    if (hash2(hx, hy, 381) > 0.75) continue;
    const cx = (hx + 0.2 + 0.6 * hash2(hx, hy, 382)) * S, cy = (hy + 0.2 + 0.6 * hash2(hx, hy, 383)) * S;
    const R = 2.4 + hash2(hx, hy, 384) * 3.4, e = 0.7 + 0.3 * hash2(hx, hy, 385);
    const dx = (wx - cx) / R, dy = (wy - cy) / (R * e), q = dx * dx + dy * dy;
    if (q < 1) {
      const t = hash2(hx, hy, 386);
      const col: RGB = t < 0.3 ? [214, 220, 224] : t < 0.6 ? [150, 164, 176] : t < 0.85 ? [118, 126, 136] : [196, 184, 168];
      let s = dx + dy < -0.5 ? 1.14 : q > 0.62 ? 0.78 : 0.98;
      if (q > 1 - 0.9 * inv / R) s *= 0.8;
      c[0] = col[0] * s; c[1] = col[1] * s; c[2] = col[2] * s;
      return;
    }
    if (q < 1.5) l *= 0.86;
  }
  const gr = hash2(Math.floor(wx), Math.floor(wy), 387);
  if (gr > 0.94) l *= 0.92; else if (gr < 0.04) l *= 1.04;
  c[0] = r * l; c[1] = g * l; c[2] = b * l;
};

// ================================================================ giant water lilies
/** Dark rich mud under the giant pads, with their thick reddish stalks rising and fallen petals. */
export const victoriaShader: Shader = (wx, wy, _inv, c) => {
  const n = fbm(wx / 56, wy / 56, 390, 3);
  const r = 74, g = 80, b = 54;
  let l = 0.86 + 0.28 * n;
  const S = 22, sx = Math.floor(wx / S), sy = Math.floor(wy / S);
  if (hash2(sx, sy, 391) < 0.4) {
    const cx = (sx + 0.2 + 0.6 * hash2(sx, sy, 392)) * S, cy = (sy + 0.2 + 0.6 * hash2(sx, sy, 393)) * S;
    const d = Math.hypot(wx - cx, wy - cy);
    if (d < 2.2) { const q = d < 1 ? 1.1 : 0.9; c[0] = 120 * q; c[1] = 72 * q; c[2] = 56 * q; return; }
    if (d < 3.4) l *= 0.78;
  }
  const P = 13, px = Math.floor(wx / P), py = Math.floor(wy / P);
  if (hash2(px, py, 394) < 0.12) {
    const cx = (px + 0.3 + 0.4 * hash2(px, py, 395)) * P, cy = (py + 0.3 + 0.4 * hash2(px, py, 396)) * P;
    if (Math.hypot(wx - cx, (wy - cy) * 1.6) < 1.6) { c[0] = 214; c[1] = 200; c[2] = 196; return; }
  }
  if (hash2(Math.floor(wx), Math.floor(wy), 397) > 0.95) l *= 0.88;
  c[0] = r * l; c[1] = g * l; c[2] = b * l;
};

export const LAND_SHADERS = { onsen: onsenShader, crystal: crystalShader, village: villageShader, mangrove: mangroveShader, frost: frostShader, victoria: victoriaShader };
