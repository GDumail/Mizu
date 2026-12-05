import { clamp, mulberry32, smooth, type Rng, type RGB } from '../../core/math';
import type { View } from '../koi/render';
import type { Environment } from './environment';

/**
 * Clouds passing over the pond, as pixel-art cumulus: rounded heaps on a flat base, the lower
 * puffs standing in front of the higher ones with a thin line along their top, lit from the upper
 * left, shaded towards the base, with flat wisps trailing off the sides. Twenty of them, no two
 * alike. By day the whole cloud shows, white and translucent; at night or in the rain only its
 * shape, dark, as a shadow.
 */

const COUNT = 20;
/** canvas pixels per cloud pixel at zoom 1: a little coarser than the pond, as in the sky */
const GRAIN = 1;

// white, lavender-shaded cloud colours, from the light side to the base
const HI: RGB = [253, 248, 232];
const BODY: RGB = [237, 237, 250];
const MID: RGB = [213, 213, 238];
const LOW: RGB = [190, 189, 225];
const LINE: RGB = [148, 144, 200];
const DARK: RGB = [12, 26, 36];

type Kind = 'heap' | 'tower' | 'bank' | 'puff' | 'pair';
const KINDS: Kind[] = ['heap', 'tower', 'bank', 'puff', 'pair', 'heap', 'puff', 'tower', 'heap', 'bank',
  'pair', 'puff', 'heap', 'tower', 'bank', 'heap', 'puff', 'pair', 'tower', 'bank'];

/** a puff: a circle on top of a column widening down to the base; `layer` 0 is the farthest */
interface Puff { x: number; y: number; r: number; layer: number; line: boolean }
/** a flat streak of cloud near the base */
interface Wisp { x: number; y: number; hl: number; hh: number; line: boolean }

export interface CloudArt { lit: HTMLCanvasElement; dark: HTMLCanvasElement; w: number; h: number }

const rnd = (r: Rng, a: number, b: number) => a + (b - a) * r();

/** a dome across [0, 1] peaking at `c` */
function dome(u: number, c: number, sharp: number) {
  if (u <= 0 || u >= 1) return 0;
  const t = u < c ? 0.5 * u / c : 0.5 + 0.5 * (u - c) / (1 - c);
  return Math.pow(Math.sin(Math.PI * t), sharp);
}

/** the shape of cloud `i`: its puffs and wisps, on a base at y = H, from x = 0 to W */
function shape(i: number) {
  const r = mulberry32(9001 + i * 7919), kind = KINDS[i % KINDS.length];
  let W: number, H: number, top: (u: number) => number;
  if (kind === 'tower') {
    W = Math.round(rnd(r, 44, 62)); H = Math.round(W * rnd(r, 0.7, 0.86));
    const c = rnd(r, 0.4, 0.6); top = u => dome(u, c, 1.3);
  } else if (kind === 'bank') {
    W = Math.round(rnd(r, 92, 128)); H = Math.round(W * rnd(r, 0.17, 0.23));
    const ph = r() * 6, k = rnd(r, 9, 14);
    top = u => dome(u, 0.5, 0.25) * (0.72 + 0.28 * Math.sin(u * k + ph));
  } else if (kind === 'puff') {
    W = Math.round(rnd(r, 26, 40)); H = Math.round(W * rnd(r, 0.42, 0.55));
    const c = rnd(r, 0.38, 0.62); top = u => dome(u, c, 0.8);
  } else if (kind === 'pair') {
    W = Math.round(rnd(r, 80, 108)); H = Math.round(W * rnd(r, 0.36, 0.44));
    const a = rnd(r, 0.24, 0.34), b = rnd(r, 0.62, 0.74), s = rnd(r, 0.6, 0.8), big = r() < 0.5;
    top = u => Math.max(dome(u / (a * 2), 0.5, 0.75) * (big ? 1 : s), dome((u - (b * 2 - 1)) / ((1 - b) * 2), 0.5, 0.75) * (big ? s : 1));
  } else {
    W = Math.round(rnd(r, 60, 88)); H = Math.round(W * rnd(r, 0.4, 0.52));
    const c = rnd(r, 0.35, 0.65); top = u => dome(u, c, 0.7);
  }
  const puffs: Puff[] = [];
  // the far row draws the outline of the heap
  const n0 = clamp(Math.round(W / (Math.min(H, W * 0.5) * 0.36)), 4, 13);
  for (let j = 0; j < n0; j++) {
    const u = 0.06 + 0.88 * (j + (r() - 0.5) * 0.6) / (n0 - 1), ht = top(u) * H;
    if (ht < 3) continue;
    const rad = Math.max(3, Math.min(ht, H * 0.3) * rnd(r, 0.75, 1.15) + ht * 0.12);
    puffs.push({ x: u * W, y: H - ht + rad, r: rad, layer: 0, line: false });
  }
  // nearer, lower puffs in front of it
  const n1 = clamp(Math.round(W / (H * 0.95)), 1, 4);
  for (let j = 0; j < n1; j++) {
    const u = 0.14 + 0.72 * (j + 0.5 + (r() - 0.5) * 0.7) / n1, ht = top(u) * H * rnd(r, 0.55, 0.78);
    if (ht < 5) continue;
    const rad = Math.max(4, ht * rnd(r, 0.45, 0.6));
    puffs.push({ x: u * W, y: H - ht + rad, r: rad, layer: 1, line: r() < 0.8 });
  }
  const n2 = kind === 'puff' ? 1 : clamp(Math.round(W / 42), 1, 3);
  for (let j = 0; j < n2; j++) {
    const u = 0.15 + 0.7 * (j + 0.5 + (r() - 0.5) * 0.8) / n2, ht = Math.min(top(u) * H * 0.62, H * rnd(r, 0.3, 0.44));
    if (ht < 5) continue;
    const rad = Math.max(4, ht * rnd(r, 0.55, 0.7));
    puffs.push({ x: u * W, y: H - ht + rad, r: rad, layer: 2, line: r() < 0.75 });
  }
  // flat wisps along the base, trailing off one side or both
  const wisps: Wisp[] = [];
  const nw = kind === 'puff' ? (r() < 0.5 ? 1 : 0) : 1 + Math.floor(r() * (kind === 'bank' ? 3 : 2.4));
  for (let j = 0; j < nw; j++) {
    const left = j === 0 ? r() < 0.5 : r() < 0.5, out = rnd(r, 0.1, 0.32) * W, inn = rnd(r, 0.2, 0.45) * W;
    const x0 = left ? -out : W - inn, x1 = left ? inn : W + out;
    wisps.push({ x: (x0 + x1) / 2, y: H - rnd(r, 1, 3.5) - j * 2.5, hl: (x1 - x0) / 2, hh: rnd(r, 1.1, 1.8), line: r() < 0.6 });
  }
  // the base is flat, with a step or two
  const steps: number[] = [];
  let s = 0;
  for (let x = 0; x <= W + 2; x++) { if (r() < 0.07) s = s ? 0 : 1; steps.push(s); }
  return { W, H, puffs, wisps, steps };
}

/** paints cloud `i` (and its dark shape) at one canvas pixel per cloud pixel */
export function buildCloud(i: number): CloudArt {
  const { W, H, puffs, wisps, steps } = shape(i);
  let x0 = 0, x1 = W, y0 = H;
  for (const p of puffs) { x0 = Math.min(x0, p.x - p.r); x1 = Math.max(x1, p.x + p.r); y0 = Math.min(y0, p.y - p.r); }
  for (const w of wisps) { x0 = Math.min(x0, w.x - w.hl); x1 = Math.max(x1, w.x + w.hl); }
  const ox = Math.floor(x0) - 1, oy = Math.floor(y0) - 1, w = Math.ceil(x1) - ox + 2, h = H - oy + 3;
  // who owns each pixel: the nearest puff covering it (wisps nearest of all), -1 for sky
  const own = new Int16Array(w * h).fill(-1);
  const NW = puffs.length;
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const x = px + ox + 0.5, y = py + oy + 0.5;
    let o = -1;
    for (let k = wisps.length - 1; k >= 0 && o < 0; k--) {
      const q = wisps[k], dx = (x - q.x) / q.hl, dy = (y - q.y) / q.hh;
      if (dx * dx * dx * dx + dy * dy < 1) o = NW + k;
    }
    if (o < 0) {
      const base = H - (steps[clamp(Math.floor(x), 0, steps.length - 1)] ?? 0);
      if (y < base) for (let k = NW - 1; k >= 0; k--) {
        const p = puffs[k], dx = x - p.x, dy = y - p.y;
        if (dx * dx + dy * dy < p.r * p.r || (y > p.y && Math.abs(dx) < p.r + (y - p.y) * 0.35)) { o = k; break; }
      }
    }
    own[py * w + px] = o;
  }
  const layer = (o: number) => (o >= NW ? 3 : puffs[o].layer);
  const lined = (o: number) => (o >= NW ? wisps[o - NW].line : puffs[o].line);
  const lit = document.createElement('canvas'), dark = document.createElement('canvas');
  lit.width = dark.width = w; lit.height = dark.height = h;
  const lc = lit.getContext('2d')!, dc = dark.getContext('2d')!;
  const li = lc.createImageData(w, h), di = dc.createImageData(w, h);
  // light from the upper left, a little in front
  const LX = -0.55, LY = -0.68, LZ = 0.48;
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const o = own[py * w + px];
    if (o < 0) continue;
    const x = px + ox + 0.5, y = py + oy + 0.5, L = layer(o);
    // the top edge of a nearer puff, where it stands in front of a farther one: an arc over its
    // upper left, never down its sides
    let edge = false;
    const arc = o >= NW || (y < puffs[o].y + puffs[o].r * 0.1 && x - puffs[o].x < puffs[o].r * 0.55);
    if (arc && lined(o)) for (const [ax, ay] of [[0, -1], [-1, 0], [1, 0], [-1, -1], [1, -1]]) {
      const qx = px + ax, qy = py + ay;
      if (qx < 0 || qy < 0 || qx >= w) continue;
      const q = own[qy * w + qx];
      if (q >= 0 && layer(q) < L) { edge = true; break; }
    }
    let col: RGB;
    if (edge) col = LINE;
    else {
      let s: number;
      if (o >= NW) {
        // wisps: flat, lighter on top
        const q = wisps[o - NW];
        s = y < q.y - q.hh * 0.3 ? 0.55 : 0.32;
      } else {
        const p = puffs[o], dx = clamp((x - p.x) / p.r, -1, 1), dy = y < p.y ? (y - p.y) / p.r : 0;
        const nz = Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy));
        s = 0.5 + 0.5 * (LX * dx + LY * dy + LZ * nz);
        // the far puffs sit a little in the shade of the near ones
        s -= (2 - L) * 0.03;
      }
      // the underside is in shadow
      s -= 0.42 * smooth(clamp((y - (H - H * 0.34)) / (H * 0.34), 0, 1));
      col = s > 0.74 ? HI : s > 0.47 ? BODY : s > 0.29 ? MID : LOW;
    }
    const k = (py * w + px) * 4;
    li.data[k] = col[0]; li.data[k + 1] = col[1]; li.data[k + 2] = col[2]; li.data[k + 3] = 255;
    di.data[k] = DARK[0]; di.data[k + 1] = DARK[1]; di.data[k + 2] = DARK[2]; di.data[k + 3] = 255;
  }
  lc.putImageData(li, 0, 0);
  dc.putImageData(di, 0, 0);
  return { lit, dark, w, h };
}

interface Slot { ox: number; oy: number; speed: number; need: number }

/** the clouds drifting over the pond with the wind, more of them the greyer the sky */
export class Clouds {
  private art: (CloudArt | null)[] = new Array(COUNT).fill(null);
  private slots: Slot[];

  constructor() {
    const r = mulberry32(4242), order = Array.from({ length: COUNT }, (_, i) => i);
    for (let i = COUNT - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    this.slots = order.map((o, i) => ({ ox: r(), oy: r(), speed: 0.8 + 0.4 * r(), need: o / COUNT + (i % 2) * 0.01 }));
  }

  /** all twenty, painted now (for the bench and previews) */
  get all(): CloudArt[] { return this.art.map((a, i) => a ?? (this.art[i] = buildCloud(i))); }

  /** drawn over the koi and the lily pads, before the night tint */
  draw(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number) {
    const w = env.weather, z = 1 / (v.zoom || 1);
    // a few fair-weather clouds even on clear days, the sky full of them in a storm
    const cover = 0.14 + w.cloud * 0.92;
    const veil = 1 - w.fog * 0.5;
    // white by day, a dark shape at night and under the rain
    const dark = smooth(clamp(Math.max((0.62 - env.daylight) / 0.42, w.rain * 1.6), 0, 1));
    const p = Math.max(1, Math.round(GRAIN * z));
    const P = Math.round((Math.max(v.w, v.h) + 190 * p) * 1.3);
    const smoothing = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    let painted = false;
    for (let i = 0; i < COUNT; i++) {
      const s = this.slots[i], f = clamp((cover - s.need) / 0.07, 0, 1) * veil;
      if (f <= 0.01) continue;
      const mx = ((s.ox * P + time * 7 * z * s.speed - v.camX * v.ppu) % P + P) % P;
      const my = ((s.oy * P + time * 3 * z * s.speed - v.camY * v.ppu) % P + P) % P;
      let a = this.art[i];
      if (!a) {
        // painted when first needed, one a frame
        if (painted || mx > v.w + 190 * p || my > v.h + 120 * p) continue;
        a = this.art[i] = buildCloud(i);
        painted = true;
      }
      const sw = a.w * p, sh = a.h * p;
      if (mx >= v.w + sw || my >= v.h + sh) continue;
      const x = Math.round(mx - sw), y = Math.round(my - sh);
      if (dark < 0.99) { ctx.globalAlpha = 0.42 * f * (1 - dark); ctx.drawImage(a.lit, x, y, sw, sh); }
      if (dark > 0.01) { ctx.globalAlpha = 0.44 * f * dark; ctx.drawImage(a.dark, x, y, sw, sh); }
    }
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = smoothing;
  }
}
