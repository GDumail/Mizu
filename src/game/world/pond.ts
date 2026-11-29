import { fbm, hash2, mulberry32, smoothstep, TAU, vnoise, type RGB } from '../../core/math';
import type { View } from '../koi/render';
import { BIOMES, biomeAt, SHADERS, type BiomeW } from './biomes';
import { PixelLayer } from './surface';

export const CHUNK = 192;
/** floor chunks are smaller so one rebuild never costs more than a few milliseconds */
const FC = 96;
/** 1 = the floor stays aligned with the world (biomes, currents and visuals always match) */
export const FLOOR_PARALLAX = 1;

const SAND: RGB = [196, 188, 154];
const SILT: RGB = [150, 142, 112];
const MOSS: RGB = [118, 140, 88];
const PEBBLES: RGB[] = [[170, 166, 156], [140, 132, 120], [196, 184, 160], [120, 118, 116], [178, 150, 120]];
const ROCK: RGB = [128, 128, 124];

interface Chunk { canvas: HTMLCanvasElement; plants: Plant[]; q: number }
interface Plant { x: number; y: number; h: number; blades: number; seed: number; hue: number }

/** Infinite procedural pond floor rendered in pixel-art chunks. */
export class PondFloor {
  private cache = new Map<string, Chunk>();

  private quant(ppu: number) { return Math.pow(1.08, Math.round(Math.log(ppu) / Math.log(1.08))); }

  private build(cx: number, cy: number, ppu: number): Chunk {
    const size = Math.ceil(FC * ppu);
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const x0 = cx * FC, y0 = cy * FC;
    const inv = 1 / ppu;
    const PEB = 7;   // pebble cell size
    const RCK = 64;  // rock cell size
    // biome weights on a coarse grid, bilinearly interpolated per pixel
    const G = 6, GN = Math.ceil(size / G) + 2;
    const grid: Record<string, Float32Array> = {};
    for (const bi of BIOMES) grid[bi] = new Float32Array(GN * GN);
    const tmp = {} as BiomeW;
    for (let gy = 0; gy < GN; gy++) for (let gx = 0; gx < GN; gx++) {
      biomeAt(x0 + gx * G * inv, y0 + gy * G * inv, tmp);
      for (const bi of BIOMES) grid[bi][gy * GN + gx] = tmp[bi];
    }
    const wAt = (bi: string, px: number, py: number) => {
      const fx = px / G, fy = py / G, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      const a = grid[bi], i = iy * GN + ix;
      return (a[i] * (1 - tx) + a[i + 1] * tx) * (1 - ty) + (a[i + GN] * (1 - tx) + a[i + GN + 1] * tx) * ty;
    };
    const sc = [0, 0, 0];
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const wx = x0 + (px + 0.5) * inv, wy = y0 + (py + 0.5) * inv;
        let r = 0, g = 0, b = 0;
        const wG = wAt('garden', px, py);
        if (wG > 0.01) {
        const n = fbm(wx / 110, wy / 110, 3, 3);
        const m = fbm(wx / 47 + 40, wy / 47, 9, 2);
        // soft blend sand → silt → moss
        const ts = smoothstep(0.5, 0.62, n), tm = smoothstep(0.46, 0.36, n);
        const shadeM = 0.9 + 0.1 * m;
        r = (SILT[0] + (SAND[0] - SILT[0]) * ts + (MOSS[0] - SILT[0]) * tm) * shadeM;
        g = (SILT[1] + (SAND[1] - SILT[1]) * ts + (MOSS[1] - SILT[1]) * tm) * shadeM;
        b = (SILT[2] + (SAND[2] - SILT[2]) * ts + (MOSS[2] - SILT[2]) * tm) * shadeM;
        // posterise lightly for a pixel-art feel
        r = Math.round(r / 6) * 6; g = Math.round(g / 6) * 6; b = Math.round(b / 6) * 6;
        // grain
        const gr = hash2(Math.floor(wx), Math.floor(wy), 5);
        if (gr > 0.93) { r += 14; g += 14; b += 12; } else if (gr < 0.05) { r -= 14; g -= 14; b -= 12; }

        // big rocks
        const rcx = Math.floor(wx / RCK), rcy = Math.floor(wy / RCK);
        let rocked = false;
        for (let oy = -1; oy <= 1 && !rocked; oy++) for (let ox = -1; ox <= 1; ox++) {
          const hx = rcx + ox, hy = rcy + oy;
          if (hash2(hx, hy, 77) > 0.22) continue;
          const ccx = (hx + 0.2 + hash2(hx, hy, 78) * 0.6) * RCK, ccy = (hy + 0.2 + hash2(hx, hy, 79) * 0.6) * RCK;
          const rad = 7 + hash2(hx, hy, 80) * 13;
          const dx = wx - ccx, dy = wy - ccy;
          const ang = Math.atan2(dy, dx);
          const rr = rad * (0.82 + 0.3 * vnoise(Math.cos(ang) * 2 + hx, Math.sin(ang) * 2 + hy, 81));
          const dist = Math.hypot(dx, dy);
          if (dist < rr) {
            const nx = dx / rr, ny = dy / rr;
            let l = 0.82 - (nx + ny) * 0.28 + (1 - dist / rr) * 0.12;
            l = Math.round(l * 5) / 5;
            const tone = 0.9 + 0.2 * hash2(hx, hy, 82);
            const moss = vnoise(wx / 5, wy / 5, 83) > 0.62 && ny < 0;
            r = (moss ? 110 : ROCK[0] * tone) * l; g = (moss ? 140 : ROCK[1] * tone) * l; b = (moss ? 92 : ROCK[2] * tone) * l;
            if (dist > rr - inv * 1.2) { r *= 0.55; g *= 0.58; b *= 0.6; }
            rocked = true; break;
          } else if (dist < rr + 3) { // contact shadow
            r *= 0.82; g *= 0.84; b *= 0.86;
          }
        }

        // pebbles
        if (!rocked && m > 0.42) {
          const pcx = Math.floor(wx / PEB), pcy = Math.floor(wy / PEB);
          for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
            const hx = pcx + ox, hy = pcy + oy;
            const hh = hash2(hx, hy, 11);
            if (hh > (m - 0.42) * 1.4) continue;
            const ccx = (hx + hash2(hx, hy, 12)) * PEB, ccy = (hy + hash2(hx, hy, 13)) * PEB;
            const rad = 1.2 + hash2(hx, hy, 14) * 2.4;
            const dx = (wx - ccx) / rad, dy = (wy - ccy) / (rad * (0.75 + 0.3 * hash2(hx, hy, 15)));
            const q = dx * dx + dy * dy;
            if (q < 1) {
              const pc = PEBBLES[(hash2(hx, hy, 16) * PEBBLES.length) | 0];
              const l = q > 0.6 ? 0.72 : dx + dy < -0.5 ? 1.16 : 0.95;
              r = pc[0] * l; g = pc[1] * l; b = pc[2] * l;
            }
          }
        }
        r *= wG; g *= wG; b *= wG;
        }
        for (let bi = 1; bi < BIOMES.length; bi++) {
          const id = BIOMES[bi];
          const w = wAt(id, px, py);
          if (w <= 0.01) continue;
          SHADERS[id]!(wx, wy, inv, sc);
          r += sc[0] * w; g += sc[1] * w; b += sc[2] * w;
        }
        const k = (py * size + px) * 4;
        d[k] = r; d[k + 1] = g; d[k + 2] = b; d[k + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // swaying plants anchored in this chunk
    const rnd = mulberry32((cx * 73856093) ^ (cy * 19349663));
    const plants: Plant[] = [];
    const np = Math.floor(rnd() * 1.6); // smaller chunks: same plant density as before
    for (let i = 0; i < np; i++) {
      const px = x0 + rnd() * FC, py = y0 + rnd() * FC;
      const bw = biomeAt(px, py, {} as BiomeW);
      if (bw.stream > 0.3 || bw.reef > 0.3 || bw.beach > 0.3) continue; // the current keeps streams clear; corals cover the reef; bare sand on beaches
      const kelp = bw.deep > 0.5;
      if (!kelp && fbm(px / 110, py / 110, 3, 3) > 0.5 && bw.garden > 0.5) continue; // plants grow on silt / moss
      const cl = (kelp ? 3 : 1) + Math.floor(rnd() * 3);
      for (let j = 0; j < cl; j++) plants.push({ x: px + (rnd() - 0.5) * 20, y: py + (rnd() - 0.5) * 20, h: kelp ? 30 + rnd() * 28 : 10 + rnd() * 16, blades: 3 + Math.floor(rnd() * 4), seed: rnd() * 100, hue: kelp ? -0.6 : rnd() });
    }
    return { canvas: cv, plants, q: ppu };
  }

  /** Draw floor + plants. Builds at most a couple of chunks per frame to avoid hitches. */
  draw(ctx: CanvasRenderingContext2D, v: View, time: number) {
    // Zoom changes (level-ups) no longer wipe the cache: chunks built at the previous zoom keep being
    // drawn (scaled) while fresh ones are rebuilt within a small time budget, so nothing hitches.
    const q = this.quant(v.ppu);
    const t0 = performance.now();
    let staleRebuilds = 1;
    const camX = v.camX * FLOOR_PARALLAX, camY = v.camY * FLOOR_PARALLAX;
    const P = v.ppu;
    const halfW = v.w / 2 / P, halfH = v.h / 2 / P;
    const c0 = Math.floor((camX - halfW) / FC), c1 = Math.floor((camX + halfW) / FC);
    const r0 = Math.floor((camY - halfH) / FC), r1 = Math.floor((camY + halfH) / FC);
    const plants: Plant[] = [];
    for (let cy = r0; cy <= r1; cy++) for (let cx = c0; cx <= c1; cx++) {
      const key = cx + ',' + cy;
      let ch = this.cache.get(key);
      const elapsed = performance.now() - t0;
      if (!ch && (elapsed < 6 || this.cache.size === 0)) { ch = this.build(cx, cy, q); this.cache.set(key, ch); }
      else if (ch && ch.q !== q && staleRebuilds > 0 && elapsed < 3) { staleRebuilds--; ch = this.build(cx, cy, q); this.cache.set(key, ch); }
      const sx = Math.round((cx * FC - camX) * P + v.w / 2), sy = Math.round((cy * FC - camY) * P + v.h / 2);
      const ex = Math.round(((cx + 1) * FC - camX) * P + v.w / 2), ey = Math.round(((cy + 1) * FC - camY) * P + v.h / 2);
      if (ch) { ctx.drawImage(ch.canvas, sx, sy, ex - sx, ey - sy); plants.push(...ch.plants); }
      else { ctx.fillStyle = '#9c9878'; ctx.fillRect(sx, sy, ex - sx, ey - sy); }
    }
    // evict far chunks
    if (this.cache.size > 160) {
      for (const k of this.cache.keys()) {
        const [x, y] = k.split(',').map(Number);
        if (x < c0 - 3 || x > c1 + 3 || y < r0 - 3 || y > r1 + 3) this.cache.delete(k);
      }
    }
    // plants
    for (const p of plants) {
      const bx = (p.x - camX) * P + v.w / 2, by = (p.y - camY) * P + v.h / 2;
      if (bx < -40 || by < -40 || bx > v.w + 40 || by > v.h + 40) continue;
      for (let b = 0; b < p.blades; b++) {
        const a0 = (b / p.blades) * TAU + p.seed;
        const len = p.h * P * (0.6 + 0.4 * Math.sin(p.seed + b * 2.1) ** 2);
        const steps = Math.max(3, Math.ceil(len));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const sway = Math.sin(time * 0.9 + p.seed + b + t * 2) * t * t * 3 * P;
          const x = bx + Math.cos(a0) * len * t * 0.55 + sway, y = by + Math.sin(a0) * len * t * 0.55 - t * len * 0.3;
          const g = 110 + t * 70 + p.hue * 20;
          ctx.fillStyle = `rgb(${60 + p.hue * 30 + t * 30},${g},${70 + t * 20})`;
          ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
        }
      }
    }
  }
}

/** Tileable animated caustics (Voronoi edges), pre-rendered frames. */
interface CellLight { ix: number; iy: number; cell: number; age: number; life: number; peak: number }

export class Caustics {
  frames: HTMLCanvasElement[] = [];
  readonly size = 64;
  /** per frame: owner cell of every tile pixel, edge distance (x10) and cell centres */
  private owner: Uint8Array[] = [];
  private edge: Uint8Array[] = [];
  private centres: { x: number; y: number }[][] = [];
  private lights: CellLight[] = [];
  private spawnAcc = 0;
  private lastTime = 0;
  private glow = new PixelLayer();
  private anchor = { x: 0, y: 0, px: 0, py: 0, ppu: 0 };
  cellLights = true;
  constructor() {
    const S = this.size, F = 32, N = 26;
    const rnd = mulberry32(42);
    const pts = Array.from({ length: N }, () => ({ x: rnd() * S, y: rnd() * S, r: 2 + rnd() * 3.5, p: rnd() * TAU, d: rnd() < 0.5 ? 1 : -1 }));
    for (let f = 0; f < F; f++) {
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      const ctx = cv.getContext('2d')!;
      const img = ctx.createImageData(S, S);
      const ph = (f / F) * TAU;
      const cur = pts.map(p => ({ x: p.x + Math.cos(ph * p.d + p.p) * p.r, y: p.y + Math.sin(ph * p.d + p.p) * p.r }));
      const own = new Uint8Array(S * S), edg = new Uint8Array(S * S);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        let f1 = 1e9, f2 = 1e9, bi = 0;
        // domain warp keeps the light lines wobbly and organic (periodic in x/y and time)
        const wx = x + Math.sin((y / S) * TAU * 2 + ph) * 1.6, wy = y + Math.sin((x / S) * TAU * 2 - ph) * 1.6;
        cur.forEach((c, ci) => {
          for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
            const dx = wx - (c.x + ox * S), dy = wy - (c.y + oy * S);
            const dd = dx * dx + dy * dy;
            if (dd < f1) { f2 = f1; f1 = dd; bi = ci; } else if (dd < f2) f2 = dd;
          }
        });
        const e = Math.sqrt(f2) - Math.sqrt(f1);
        const k = (y * S + x) * 4;
        own[y * S + x] = bi; edg[y * S + x] = Math.min(255, Math.round(e * 10));
        let a = e < 0.8 ? 1 : e < 1.7 ? 0.4 : 0;
        // a cell squeezed by its neighbours used to fill with light on every tile at once:
        // fade those tiny cells out instead (individual cells are lit on purpose below)
        a *= smoothstep(1.2, 3.2, Math.sqrt(f1));
        img.data[k] = 235; img.data[k + 1] = 255; img.data[k + 2] = 245; img.data[k + 3] = a * 255;
      }
      ctx.putImageData(img, 0, 0);
      this.frames.push(cv);
      this.owner.push(own); this.edge.push(edg); this.centres.push(cur);
    }
  }

  private layer = document.createElement('canvas');
  private mc = [document.createElement('canvas'), document.createElement('canvas')];
  private maskCanvases(w: number, h: number) {
    for (const c of this.mc) if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return this.mc;
  }
  private masks = [noiseTile(128, 77, 2.5, [255, 255, 255], 0.3, 0.62), noiseTile(128, 91, 3.5, [255, 255, 255], 0.28, 0.6)];

  /**
   * The repeating caustic tile, lit through two drifting noise masks: the pattern repeats,
   * but each area brightens and fades on its own instead of every tile pulsing together.
   */
  draw(ctx: CanvasRenderingContext2D, v: View, time: number, alpha: number) {
    if (alpha <= 0.01) return;
    const L = this.layer;
    if (L.width !== v.w || L.height !== v.h) { L.width = v.w; L.height = v.h; }
    const c = L.getContext('2d')!;
    c.imageSmoothingEnabled = false;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, v.w, v.h);
    const T = this.size, F = this.frames.length;
    // Tile phase anchored on the camera: when the zoom changes (level-up), the phase is re-based
    // around the current position instead of jumping by camX * Δppu (which made the tiles race
    // across the screen far from home).
    if (v.ppu !== this.anchor.ppu) {
      const ox = this.anchor.px + (v.camX - this.anchor.x) * this.anchor.ppu;
      const oy = this.anchor.py + (v.camY - this.anchor.y) * this.anchor.ppu;
      this.anchor = { x: v.camX, y: v.camY, px: this.anchor.ppu ? ox : v.camX * v.ppu, py: this.anchor.ppu ? oy : v.camY * v.ppu, ppu: v.ppu };
    }
    const bx = this.anchor.px + (v.camX - this.anchor.x) * v.ppu * FLOOR_PARALLAX;
    const by = this.anchor.py + (v.camY - this.anchor.y) * v.ppu * FLOOR_PARALLAX;
    const tile = (cc: CanvasRenderingContext2D, img: CanvasImageSource, offX: number, offY: number, size: number) => {
      const ox = Math.round(-(((offX % size) + size) % size)), oy = Math.round(-(((offY % size) + size) % size));
      for (let y = oy; y < v.h; y += size) for (let x = ox; x < v.w; x += size) cc.drawImage(img, x, y, size, size);
    };
    // the classic repeating caustic pattern (one layer, crisp)...
    c.globalCompositeOperation = 'source-over';
    tile(c, this.frames[Math.floor(time * 6) % F], bx, by, T);
    // ...lit by a drifting, non-repeating brightness mask = product of two noise fields (built full-screen first:
    // destination-in clears everything outside the drawn image, so it must be one draw)
    const [M, M2] = this.maskCanvases(v.w, v.h);
    const m = M.getContext('2d')!, m2 = M2.getContext('2d')!;
    m.globalCompositeOperation = 'source-over'; m.clearRect(0, 0, v.w, v.h);
    m2.clearRect(0, 0, v.w, v.h);
    tile(m, this.masks[0], bx * 0.9 + time * 7, by * 0.9 + time * 3, 128 * 3);
    tile(m2, this.masks[1], bx * 1.1 - time * 5, by * 1.1 + time * 6, 128 * 2);
    m.globalCompositeOperation = 'destination-in';
    m.drawImage(M2, 0, 0);
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(M, 0, 0);
    ctx.globalAlpha = Math.min(1, alpha * 2.4);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(L, 0, 0);
    ctx.globalAlpha = 1;
    if (this.cellLights) this.drawCellLights(ctx, v, time, alpha, bx, by);
    ctx.globalCompositeOperation = 'source-over';
  }

  /**
   * Individual tiles light up at random: ~3-4 new cells every 200 ms anywhere on screen,
   * each filling with light (following its animated shape exactly) and fading out again.
   */
  private drawCellLights(ctx: CanvasRenderingContext2D, v: View, time: number, alpha: number, bx: number, by: number) {
    const S = this.size, F = this.frames.length;
    const fi = Math.floor(time * 6) % F;
    const dt = Math.min(0.1, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    const tilesX = Math.ceil(v.w / S) + 2, tilesY = Math.ceil(v.h / S) + 2;
    const ix0 = Math.floor(bx / S) - 1, iy0 = Math.floor(by / S) - 1;
    this.spawnAcc += dt * 18 * Math.min(1.6, (tilesX * tilesY) / 20);
    while (this.spawnAcc > 1 && this.lights.length < 70) {
      this.spawnAcc--;
      this.lights.push({
        ix: ix0 + Math.floor(Math.random() * tilesX), iy: iy0 + Math.floor(Math.random() * tilesY),
        cell: Math.floor(Math.random() * this.centres[0].length), age: 0, life: 0.8 + Math.random() * 0.9, peak: 0.7 + Math.random() * 0.3,
      });
    }
    if (!this.lights.length) return;
    const L = this.glow;
    L.resize(v.w, v.h);
    L.clear();
    const own = this.owner[fi], edg = this.edge[fi], cen = this.centres[fi];
    const strength = Math.min(1, alpha * 2.4);
    for (const l of this.lights) {
      l.age += dt;
      const k = Math.sin(Math.PI * Math.min(1, l.age / l.life));
      const a = Math.min(200, 255 * 0.42 * strength * k * k * l.peak * 4);
      if (a < 2) continue;
      const c = cen[l.cell];
      const ox = l.ix * S - bx, oy = l.iy * S - by;  // tile instance origin on screen
      const cx = Math.round(c.x), cy = Math.round(c.y);
      for (let y = cy - 24; y < cy + 24; y++) {
        const sy = Math.round(oy + y);
        if (sy < 0 || sy >= v.h) continue;
        const ty = ((y % S) + S) % S;
        for (let x = cx - 24; x < cx + 24; x++) {
          const tx = ((x % S) + S) % S, i = ty * S + tx;
          if (own[i] !== l.cell || edg[i] < 8) continue;
          L.put(ox + x, sy, 235, 255, 245, a);
        }
      }
    }
    this.lights = this.lights.filter(l => l.age < l.life);
    ctx.globalCompositeOperation = 'lighter';
    L.flush(ctx);
  }
}

/** Soft tileable noise textures used for drifting cloud shadows and fog. */
export function noiseTile(size: number, seed: number, scale: number, color: RGB, lo: number, hi: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const P = scale;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    // tileable by blending 4 samples
    const u = x / size, w = y / size;
    const n = (fbm(u * P, w * P, seed, 4) * (1 - u) * (1 - w) + fbm((u - 1) * P, w * P, seed, 4) * u * (1 - w) +
      fbm(u * P, (w - 1) * P, seed, 4) * (1 - u) * w + fbm((u - 1) * P, (w - 1) * P, seed, 4) * u * w);
    let a = (n - lo) / (hi - lo);
    a = a < 0 ? 0 : a > 1 ? 1 : a;
    const k = (y * size + x) * 4;
    img.data[k] = color[0]; img.data[k + 1] = color[1]; img.data[k + 2] = color[2]; img.data[k + 3] = a * 255;
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}
