import { diag } from '../../core/diag';
import { fbm, mulberry32, smoothstep, TAU, type RGB } from '../../core/math';
import type { View } from '../koi/render';
import { biomeAt, type BiomeW } from './biomes';
import { FC, floorPixels } from './floorgen';
import { PixelLayer } from './surface';

export const CHUNK = 192;
/** 1 = the floor stays aligned with the world (biomes, currents and visuals always match) */
export const FLOOR_PARALLAX = 1;

interface Chunk { canvas: HTMLCanvasElement; plants: Plant[]; q: number }
interface Plant { x: number; y: number; h: number; blades: number; seed: number; hue: number }

/** Infinite procedural pond floor rendered in pixel-art chunks. */
export class PondFloor {
  private cache = new Map<string, Chunk>();
  /** the swaying plants, drawn pixel by pixel into one layer (not one fillRect per pixel) */
  private plantL = new PixelLayer();

  private quant(ppu: number) { return Math.pow(1.08, Math.round(Math.log(ppu) / Math.log(1.08))); }

  // chunk pixels are built by a small pool of workers, nearest-to-needed first, and the pool also
  // prefetches a margin around the view that stretches ahead of the camera, so a fast koi never
  // outruns the floor. Without workers it falls back to budgeted builds on the main thread.
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private pending = new Set<string>();
  private lastCam: { x: number; y: number } | null = null;
  private vel = { x: 0, y: 0 };
  /** until the first worker answers (they take a moment to start), visible chunks are built here */
  private ready = false;
  /** chunks wanted ahead of time (a teleport destination), built first and never evicted */
  private pre = new Set<string>();
  private lastQ = 1;
  /** visible chunks not built yet at the last draw (drawn as a flat colour meanwhile) */
  missing = 0;

  /**
   * Ask for the floor of a whole view centred on each point (world units), before the camera gets
   * there. Pass an empty list to release them.
   */
  preload(points: { x: number; y: number }[], v: View) {
    this.pre.clear();
    const halfW = v.w / 2 / v.ppu + 2, halfH = v.h / 2 / v.ppu + 2;
    for (const p of points) {
      const c0 = Math.floor((p.x * FLOOR_PARALLAX - halfW) / FC), c1 = Math.floor((p.x * FLOOR_PARALLAX + halfW) / FC);
      const r0 = Math.floor((p.y * FLOOR_PARALLAX - halfH) / FC), r1 = Math.floor((p.y * FLOOR_PARALLAX + halfH) / FC);
      for (let cy = r0; cy <= r1; cy++) for (let cx = c0; cx <= c1; cx++) this.pre.add(cx + ',' + cy);
    }
  }

  /** true once every preloaded chunk is built at the current pixel density */
  preloaded() {
    for (const k of this.pre) { const ch = this.cache.get(k); if (!ch || ch.q !== this.lastQ) return false; }
    return true;
  }

  constructor() {
    try {
      const n = Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL('./floor.worker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<{ cx: number; cy: number; q: number; px: Uint8ClampedArray }>) => {
          const { cx, cy, q, px } = e.data;
          this.ready = true;
          const key = cx + ',' + cy;
          this.pending.delete(key);
          this.idle.push(w);
          const have = this.cache.get(key);
          const t0 = performance.now();
          if (!have || have.q !== q) this.cache.set(key, this.finish(cx, cy, q, px));
          diag.count('chunkIn'); diag.count('chunkInMs', performance.now() - t0);
        };
        w.onerror = e => { diag.event('error', { msg: 'floor worker: ' + (e.message || 'failed') }); this.workers = []; this.idle = []; this.pending.clear(); };
        this.workers.push(w); this.idle.push(w);
      }
    } catch { this.workers = []; this.idle = []; }
  }

  private build(cx: number, cy: number, ppu: number): Chunk {
    diag.count('floorSync');
    return this.finish(cx, cy, ppu, floorPixels(cx, cy, ppu));
  }

  private finish(cx: number, cy: number, ppu: number, px: Uint8ClampedArray): Chunk {
    const size = Math.ceil(FC * ppu);
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    cv.getContext('2d')!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, size, size), 0, 0);
    const x0 = cx * FC, y0 = cy * FC;

    // swaying plants anchored in this chunk
    const rnd = mulberry32((cx * 73856093) ^ (cy * 19349663));
    const plants: Plant[] = [];
    const np = Math.floor(rnd() * 1.6); // smaller chunks: same plant density as before
    for (let i = 0; i < np; i++) {
      const px = x0 + rnd() * FC, py = y0 + rnd() * FC;
      const bw = biomeAt(px, py, {} as BiomeW);
      if (bw.stream > 0.3 || bw.reef > 0.3 || bw.beach > 0.3 || bw.zen > 0.3 || bw.kelp > 0.3 || bw.sakura > 0.3 || bw.crystal > 0.3 || bw.village > 0.3 || bw.frost > 0.3 || bw.victoria > 0.3 || bw.mangrove > 0.3) continue; // currents, corals, sand, raked gravel, kelp and petal carpets stay clear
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
    this.lastQ = q;
    const t0 = performance.now();
    let staleRebuilds = 1;
    const camX = v.camX * FLOOR_PARALLAX, camY = v.camY * FLOOR_PARALLAX;
    const P = v.ppu;
    const halfW = v.w / 2 / P, halfH = v.h / 2 / P;
    const c0 = Math.floor((camX - halfW) / FC), c1 = Math.floor((camX + halfW) / FC);
    const r0 = Math.floor((camY - halfH) / FC), r1 = Math.floor((camY + halfH) / FC);
    // camera speed (world units per frame, smoothed) decides how far ahead to prefetch
    if (this.lastCam) {
      const dx = camX - this.lastCam.x, dy = camY - this.lastCam.y;
      if (Math.abs(dx) + Math.abs(dy) < FC * 3) { this.vel.x += (dx - this.vel.x) * 0.2; this.vel.y += (dy - this.vel.y) * 0.2; }
    }
    this.lastCam = { x: camX, y: camY };
    const pooled = this.workers.length > 0 && this.ready;
    if (this.workers.length && !this.ready) {
      // warm the workers up with what is around the view
      for (let cy = r0 - 1; cy <= r1 + 1; cy++) for (let cx = c0 - 1; cx <= c1 + 1; cx++) {
        const key = cx + ',' + cy, worker = this.idle.pop();
        if (!worker) break;
        if (this.cache.has(key) || this.pending.has(key)) { this.idle.push(worker); continue; }
        this.pending.add(key);
        worker.postMessage({ cx, cy, q });
      }
    }
    const plants: Plant[] = [];
    let missing = 0;
    const want: { cx: number; cy: number; d: number }[] = [];
    const ask = (cx: number, cy: number, d: number) => {
      const key = cx + ',' + cy;
      const ch = this.cache.get(key);
      if ((!ch || ch.q !== q) && !this.pending.has(key)) want.push({ cx, cy, d });
    };
    for (let cy = r0; cy <= r1; cy++) for (let cx = c0; cx <= c1; cx++) {
      const key = cx + ',' + cy;
      let ch = this.cache.get(key);
      const elapsed = performance.now() - t0;
      if (!pooled || this.cache.size === 0) {
        // before the workers answer (at launch), a few chunks per frame are built here: building the
        // whole view at once froze the launch for half a second on a phone
        if (!ch && (elapsed < 8 || this.cache.size === 0)) { ch = this.build(cx, cy, q); this.cache.set(key, ch); }
        else if (ch && ch.q !== q && staleRebuilds > 0 && elapsed < 3) { staleRebuilds--; ch = this.build(cx, cy, q); this.cache.set(key, ch); }
      } else if (!ch && !this.pending.has(key) && elapsed < 3) { ch = this.build(cx, cy, q); this.cache.set(key, ch); } // e.g. right after a warp
      else ask(cx, cy, 0);
      const sx = Math.round((cx * FC - camX) * P + v.w / 2), sy = Math.round((cy * FC - camY) * P + v.h / 2);
      const ex = Math.round(((cx + 1) * FC - camX) * P + v.w / 2), ey = Math.round(((cy + 1) * FC - camY) * P + v.h / 2);
      if (ch) { ctx.drawImage(ch.canvas, sx, sy, ex - sx, ey - sy); plants.push(...ch.plants); }
      else { missing++; ctx.fillStyle = '#9c9878'; ctx.fillRect(sx, sy, ex - sx, ey - sy); }
    }
    this.missing = missing;
    // preloaded chunks first (teleport destination); without workers, build them within a budget
    for (const k of this.pre) {
      const [cx, cy] = k.split(',').map(Number);
      if (pooled) ask(cx, cy, -1);
      else {
        const ch = this.cache.get(k);
        if ((!ch || ch.q !== q) && performance.now() - t0 < 8) this.cache.set(k, this.build(cx, cy, q));
      }
    }
    if (pooled) {
      // prefetch: one chunk all around, plus up to ~1.2 s of travel ahead
      const ax = Math.max(-8, Math.min(8, this.vel.x * 72 / FC)), ay = Math.max(-8, Math.min(8, this.vel.y * 72 / FC));
      const pc0 = c0 - 1 + Math.min(0, Math.floor(ax)), pc1 = c1 + 1 + Math.max(0, Math.ceil(ax));
      const pr0 = r0 - 1 + Math.min(0, Math.floor(ay)), pr1 = r1 + 1 + Math.max(0, Math.ceil(ay));
      const mx = (c0 + c1) / 2, my = (r0 + r1) / 2;
      for (let cy = pr0; cy <= pr1; cy++) for (let cx = pc0; cx <= pc1; cx++) {
        if (cx >= c0 && cx <= c1 && cy >= r0 && cy <= r1) continue;
        ask(cx, cy, 1 + Math.hypot(cx - mx - ax, cy - my - ay) * 0.2);
      }
      want.sort((a, b) => a.d - b.d);
      for (const w of want) {
        const worker = this.idle.pop();
        if (!worker) break;
        this.pending.add(w.cx + ',' + w.cy);
        worker.postMessage({ cx: w.cx, cy: w.cy, q });
      }
    }
    // evict far chunks
    if (this.cache.size > 320) {
      for (const k of this.cache.keys()) {
        const [x, y] = k.split(',').map(Number);
        if ((x < c0 - 10 || x > c1 + 10 || y < r0 - 10 || y > r1 + 10) && !this.pre.has(k)) this.cache.delete(k);
      }
    }
    // plants
    const L = this.plantL;
    L.resize(v.w, v.h);
    L.clear();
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
          L.put(Math.round(x), Math.round(y), 60.5 + p.hue * 30 + t * 30, 110.5 + t * 70 + p.hue * 20, 70.5 + t * 20, 255);
        }
      }
    }
    L.flush(ctx);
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
