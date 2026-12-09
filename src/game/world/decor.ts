import { diag } from '../../core/diag';
import { fbm, hash2, mix, smoothstep, TAU, vnoise, type RGB } from '../../core/math';
import type { View } from '../koi/render';
import { biomeAt, KC, kelpAnchor, SAKURA_CELL, sakuraTree, type BiomeId, type BiomeW } from './biomes';
import type { Environment } from './environment';
import { PixelLayer, releaseCanvas, type Surface } from './surface';
import { CRYSTAL_CELL, CRYSTAL_COLS, crystalCluster, MANGROVE_CELL, mangroveTree, VILLAGE_CELL, villageBuilding, villageLanterns } from './lands';

const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
/** a per-season value, blended through the season change */
export function seasonal(env: Environment, table: number[]) {
  const a = table[SEASONS.indexOf(env.season)], b = table[SEASONS.indexOf(env.seasonNext)];
  return a + (b - a) * env.seasonBlend;
}

const tmpW = {} as BiomeW;
/** Biome weight at fixed world features (a kelp anchor, a tree...), computed once and kept. */
class WeightCache {
  private m = new Map<string, number>();
  get(b: BiomeId, x: number, y: number, key: string) {
    let w = this.m.get(key);
    if (w === undefined) {
      w = biomeAt(x, y, tmpW, true)[b];
      if (this.m.size > 30000) { this.m.clear(); diag.load('cache', 'clear', { name: 'decorWeights' }); }
      this.m.set(key, w);
    }
    return w;
  }
}

const PETALS: RGB[] = [[252, 198, 214], [246, 178, 200], [255, 228, 236], [236, 150, 182]];
/** sunken petals: deeper pinks, so they stay pink under the water */
const BED: RGB[] = [[255, 150, 192], [246, 118, 168], [255, 190, 216], [234, 96, 150], [255, 214, 228]];
const STIPE_DEEP: RGB = [40, 56, 40], STIPE_SURF: RGB = [132, 114, 46];
const BLADE_DEEP: RGB = [46, 70, 40], BLADE_SURF: RGB = [156, 142, 56];
const BLADDER: RGB = [212, 182, 78];
/** pixels drawn beyond each side of the view for the kelp, so moving it with the camera reveals no gap */
const KELP_PAD = 24;

interface AirPetal { x: number; y: number; z: number; vz: number; vx: number; vy: number; ph: number; col: RGB }
interface Tree { x: number; y: number; w: number; r: number; seed: number; key: string }
interface Mote { x: number; y: number; age: number; life: number; col: RGB; ph: number }
type Feat = { x: number; y: number; w: number; seed: number };

/**
 * Living details of the biomes, drawn around the koi:
 * - kelp forests: tall kelp swaying in a slow current, rising from the floor (under the koi) to
 *   spread its golden blades and floats at the surface (over the koi), with their shadows on the
 *   floor;
 * - sunken cherry trees: a carpet of fallen petals on the floor (spring and summer), the dappled
 *   shadow of the crowns, and petals fluttering down to float on the water.
 */
/**
 * Where the kelp leans, swinging slowly with the current: down and to the right in the open pond;
 * `up` (the garden): always up the screen, a little to the right.
 */
const kelpFlow = (time: number, up: boolean) => up ? -Math.PI / 2 + 0.35 + 0.4 * Math.sin(time * 0.031) : 0.7 + 0.5 * Math.sin(time * 0.031);

export class BiomeDecor {
  private bed = new PixelLayer();
  private high = new PixelLayer();
  /** the kelp fronds are drawn with the floor and shown over the koi */
  private kelpHigh = false;
  /** the kelp fronds at the surface, kept from one frame to the next */
  private kelpTop = new PixelLayer();
  private kelpOx = 0; private kelpOy = 0;
  /** the camera when the kelp was last drawn */
  private kelpAt = { ok: false, n: 0, camX: 0, camY: 0, ppu: 0, vw: 0, vh: 0 };
  /**
   * Koi moving through the water this frame (points along their spines, world units): the kelp
   * they brush against bends away, is dragged along in their wake, then sways back.
   */
  pushers: { x: number; y: number; r: number; vx: number; vy: number }[] = [];
  /** the kelp always leans up the screen (the garden) instead of with the open pond's current */
  kelpUp = false;
  /** kelp bent by passing koi: its tip's offset and speed (world units), by anchor cell */
  private bend = new Map<string, { dx: number; dy: number; vx: number; vy: number }>();
  private bendT = -1;
  private shadeCv = document.createElement('canvas');
  private shadeCtx = this.shadeCv.getContext('2d')!;
  private wc = new WeightCache();
  private canopy = new Map<string, HTMLCanvasElement>();
  /** new crowns that may still be drawn this frame */
  private canopyBudget = 0;
  private air: AirPetal[] = [];
  private airAcc = 0;
  /** strongest weight of each biome around the view this frame (cheap gate) */
  private vw = {} as BiomeW;
  private trees: Tree[] = [];
  /** game quality (0-2): lower quality skips the blades' shadows */
  quality = 2;
  private motes: Mote[] = [];
  private moteAcc = 0;
  private clusters: (Feat & { col: number })[] = [];
  private lanterns: Feat[] = [];
  private glowCv = new Map<string, HTMLCanvasElement>();
  private mangroves: Tree[] = [];
  private ice = new Map<string, { cv: HTMLCanvasElement | null; lvl: number }>();

  /** fixed features of one kind around the view, with their biome weight */
  private collect<T extends { x: number; y: number; seed: number }>(v: View, cell: number, margin: number, fn: (hx: number, hy: number) => T | null, biome: BiomeId, tag: string): (T & { w: number })[] {
    const out: (T & { w: number })[] = [];
    const halfW = v.w / 2 / v.ppu + margin, halfH = v.h / 2 / v.ppu + margin;
    const c0 = Math.floor((v.camX - halfW) / cell), c1 = Math.floor((v.camX + halfW) / cell);
    const r0 = Math.floor((v.camY - halfH) / cell), r1 = Math.floor((v.camY + halfH) / cell);
    for (let hy = r0; hy <= r1; hy++) for (let hx = c0; hx <= c1; hx++) {
      const f = fn(hx, hy);
      if (!f) continue;
      const w = this.wc.get(biome, f.x, f.y, tag + hx + ',' + hy);
      if (w > 0.3) out.push({ ...f, w });
    }
    return out;
  }

  /** a soft round glow of one colour (cached) */
  private glowOf(col: RGB): HTMLCanvasElement {
    const key = col.join();
    let cv = this.glowCv.get(key);
    if (cv) return cv;
    cv = document.createElement('canvas');
    diag.load('glow', 'new', { k: key, n: this.glowCv.size + 1 });
    cv.width = cv.height = 64;
    const c = cv.getContext('2d')!;
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},1)`);
    g.addColorStop(0.35, `rgba(${col[0]},${col[1]},${col[2]},0.45)`);
    g.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
    this.glowCv.set(key, cv);
    return cv;
  }

  /** a 5x5 sample of the view (and a margin), held for a moment so a biome at the edge never flickers in and out */
  private sampleView(v: View) {
    const prev = { ...this.vw };
    for (const k in this.vw) this.vw[k as BiomeId] = 0;
    const hw = v.w / 2 / v.ppu + 120, hh = v.h / 2 / v.ppu + 120;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const w = biomeAt(v.camX + i * hw / 2, v.camY + j * hh / 2, tmpW, true);
      for (const k in w) { const b = k as BiomeId; if (w[b] > (this.vw[b] ?? 0)) this.vw[b] = w[b]; }
    }
    for (const k in prev) { const b = k as BiomeId; this.vw[b] = Math.max(this.vw[b] ?? 0, (prev[b] ?? 0) * 0.97); }
  }

  private sx(v: View, x: number) { return (x - v.camX) * v.ppu + v.w / 2; }
  private sy(v: View, y: number) { return (y - v.camY) * v.ppu + v.h / 2; }

  /** On the floor, under the water: lower kelp, kelp shadows, petal carpet. Drawn right after the floor. */
  drawFloor(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number) {
    this.sampleView(v);
    this.clusters = this.vw.crystal > 0.02 ? this.collect(v, CRYSTAL_CELL, 50, crystalCluster, 'crystal', 'c') : [];
    this.lanterns = [];
    if (this.vw.village > 0.02) for (const b of this.collect(v, VILLAGE_CELL, 40, villageBuilding, 'village', 'h')) for (const p of villageLanterns(b)) this.lanterns.push({ x: p.x, y: p.y, w: b.w, seed: b.seed + p.x * 0.001 });
    // trees are fixed features with a cached weight: always looked up, so their shadows never blink
    this.mangroves = this.collect(v, MANGROVE_CELL, 60, mangroveTree, 'mangrove', 'm').map(t => ({ x: t.x, y: t.y, w: t.w, r: 34 + t.seed * 18, seed: t.seed, key: 'm' + t.x.toFixed(0) + ',' + t.y.toFixed(0) }));
    const L = this.bed;
    this.kelpHigh = false;
    if (this.vw.kelp > 0.02) {
      this.stepBend(v, time);
      // the kelp sways slowly: it is drawn every other frame, a little larger than the view, and
      // simply moved with the camera in between
      const P = KELP_PAD, H = this.kelpTop, k = this.kelpAt;
      const dx = Math.round((k.camX - v.camX) * v.ppu), dy = Math.round((k.camY - v.camY) * v.ppu);
      const redraw = !k.ok || (++k.n & 1) === 0 || k.ppu !== v.ppu || k.vw !== v.w || k.vh !== v.h || Math.abs(dx) > P / 2 || Math.abs(dy) > P / 2;
      if (redraw) {
        k.ok = true; k.camX = v.camX; k.camY = v.camY; k.ppu = v.ppu; k.vw = v.w; k.vh = v.h;
        // the fronds spreading at the surface (shown over the koi later), and the part near the floor
        H.resize(v.w + 2 * P, v.h + 2 * P); H.clear();
        this.kelp(H, v, time, 'high');
        H.upload();
        L.resize(v.w + 2 * P, v.h + 2 * P); L.clear();
        this.kelp(L, v, time, 'low');
        L.upload();
        // their shadow on the floor is the fronds' own silhouette, darkened on the graphics card
        const b = H.box, S = this.shadeCv, sc = this.shadeCtx;
        if (S.width !== H.w || S.height !== H.h) { S.width = H.w; S.height = H.h; }
        else sc.clearRect(0, 0, S.width, S.height);
        if (b) {
          sc.drawImage(H.canvas, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h);
          sc.globalCompositeOperation = 'source-in';
          sc.fillStyle = 'rgba(8,26,24,0.3)';
          sc.fillRect(b.x, b.y, b.w, b.h);
          sc.globalCompositeOperation = 'source-over';
        }
      }
      const ox = (redraw ? 0 : dx) - P, oy = (redraw ? 0 : dy) - P;
      const b = H.box;
      if (b) ctx.drawImage(this.shadeCv, b.x, b.y, b.w, b.h, b.x + ox + 6, b.y + oy + 8, b.w, b.h);
      L.drawTo(ctx, ox, oy);
      this.kelpHigh = true; this.kelpOx = ox; this.kelpOy = oy;
    } else this.kelpAt.ok = false;
    this.trees = [];
    const bloom = seasonal(env, [1, 0.8, 0.14, 0]);
    // the petal carpet is tiled and cached: drawn whatever the sampling says (no blinking at the edge)
    this.collectTrees(v);
    if (bloom > 0.01) this.drawCarpet(ctx, v, bloom);
  }

  /** Over the koi: kelp spreading at the surface, crowns' shadows. Drawn after the koi. */
  drawHigh(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number) {
    this.canopyBudget = 3;
    if (this.kelpHigh) { this.kelpTop.drawTo(ctx, this.kelpOx, this.kelpOy); this.kelpHigh = false; }
    // winter ice over the frozen lake (over the koi, who swim on beneath it)
    const iceK = seasonal(env, [0, 0, 0, 1]);
    if (iceK > 0.05) this.drawIce(ctx, v, iceK);
    // mangrove crowns: evergreen
    if (this.mangroves.length) {
      const sun = (0.35 + 0.65 * env.daylight) * (1 - env.weather.cloud * 0.6);
      for (const t of this.mangroves) {
        const cv = this.canopyOf(t);
        if (!cv) continue;
        const sw = Math.sin(time * 0.45 + t.seed * 9) * 1.5;
        ctx.globalAlpha = 0.22 * sun * Math.min(1, t.w * 1.5);
        ctx.drawImage(cv, Math.round(this.sx(v, t.x + 4 + sw) - cv.width / 2), Math.round(this.sy(v, t.y + 6) - cv.height / 2));
      }
      ctx.globalAlpha = 1;
    }
    if (this.trees.length) {
      const leaf = seasonal(env, [1, 1, 0.75, 0.3]);
      const sun = (0.35 + 0.65 * env.daylight) * (1 - env.weather.cloud * 0.6);
      for (const t of this.trees) {
        const cv = this.canopyOf(t);
        if (!cv) continue;
        const sw = Math.sin(time * 0.4 + t.seed * 9) * 2, sw2 = Math.cos(time * 0.33 + t.seed * 5) * 1.5;
        ctx.globalAlpha = 0.17 * leaf * sun * Math.min(1, t.w * 1.5);
        ctx.drawImage(cv, Math.round(this.sx(v, t.x + 4 + sw) - cv.width / 2), Math.round(this.sy(v, t.y + 6 + sw2) - cv.height / 2));
      }
      ctx.globalAlpha = 1;
    }
  }

  /** Above everything on the water: falling petals. Drawn after the lily pads. */
  drawAir(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number, dt: number, surface: Surface) {
    // ---- petals fluttering down from the cherry crowns, landing on the water
    const bloom = seasonal(env, [1, 0.8, 0.14, 0]);
    if (this.trees.length && bloom > 0.01) {
      this.airAcc += dt * 9 * bloom * Math.min(1, this.vw.sakura * 1.5) * (1 - env.weather.rain * 0.5);
      while (this.airAcc > 1 && this.air.length < 120) {
        this.airAcc--;
        const t = this.trees[Math.floor(Math.random() * this.trees.length)];
        const a = Math.random() * TAU, d = Math.sqrt(Math.random()) * t.r * 0.9;
        this.air.push({ x: t.x + Math.cos(a) * d, y: t.y + Math.sin(a) * d, z: 1, vz: 0.28 + Math.random() * 0.22, vx: 0, vy: 0, ph: Math.random() * TAU, col: PETALS[Math.floor(Math.random() * 4)] });
      }
    } else this.airAcc = 0;
    if (this.air.length) {
      const L = this.high;
      L.resize(v.w, v.h);
      L.clear();
      for (const p of this.air) {
        p.vx += (surface.wind.x * 7 - p.vx) * dt * 0.8;
        p.vy += (surface.wind.y * 7 - p.vy) * dt * 0.8;
        p.x += (p.vx + Math.sin(time * 2.6 + p.ph) * 9) * dt;
        p.y += (p.vy + Math.cos(time * 2.1 + p.ph) * 4) * dt;
        p.z -= p.vz * dt;
        if (p.z <= 0) { surface.addFloater(p.x, p.y, 0, p.col); continue; }
        const x = this.sx(v, p.x), y = this.sy(v, p.y);
        // its shadow on the water closes in as it comes down
        L.put(x + 2 + p.z * 10, y + 3 + p.z * 14, 20, 40, 44, 50 * (1 - p.z * 0.6));
        const c = p.col, spin = Math.sin(time * 5 + p.ph * 3);
        L.put(x, y, c[0], c[1], c[2], 240);
        if (spin > -0.3) L.put(x + 1, y, c[0] * 0.92, c[1] * 0.88, c[2] * 0.9, 240);
        if (p.z > 0.45 && spin > 0.2) L.put(x, y + 1, c[0] * 0.95, c[1] * 0.92, c[2] * 0.94, 230);
      }
      this.air = this.air.filter(p => p.z > 0 && Math.abs(p.x - v.camX) < v.w && Math.abs(p.y - v.camY) < v.h);
      L.flush(ctx);
    }
    // mangrove leaves now and then drop onto the water
    for (const t of this.mangroves) if (Math.random() < dt * 0.12 * t.w) {
      const a = Math.random() * TAU, d = Math.random() * t.r;
      surface.addFloater(t.x + Math.cos(a) * d, t.y + Math.sin(a) * d, 1, Math.random() < 0.5 ? [150, 172, 72] : [196, 178, 74]);
    }
  }

  // ------------------------------------------------------------------ hot springs, crystals, lanterns
  /**
   * Lights that shine through the night (drawn after the night tint): crystals breathing their
   * colour with sparkling motes rising from them, and village stone lanterns flickering warmly.
   */
  drawGlow(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number, dt: number) {
    const night = 1 - env.daylight;
    if (!this.clusters.length && !this.lanterns.length && !this.motes.length) return;
    ctx.globalCompositeOperation = 'lighter';
    for (const k of this.clusters) {
      const col = CRYSTAL_COLS[k.col];
      const a = (0.16 + 0.1 * Math.sin(time * (0.5 + k.seed) + k.seed * 9)) * (0.5 + 0.9 * night) * Math.min(1, k.w * 1.4);
      const size = 58 + 22 * k.seed;
      ctx.globalAlpha = a;
      ctx.drawImage(this.glowOf(col), Math.round(this.sx(v, k.x) - size / 2), Math.round(this.sy(v, k.y) - size / 2), Math.round(size), Math.round(size));
    }
    if (this.clusters.length) {
      this.moteAcc += dt * 7 * this.vw.crystal;
      while (this.moteAcc > 1 && this.motes.length < 140) {
        this.moteAcc--;
        const k = this.clusters[Math.floor(Math.random() * this.clusters.length)];
        this.motes.push({ x: k.x + (Math.random() - 0.5) * 30, y: k.y + (Math.random() - 0.5) * 30, age: 0, life: 2.5 + Math.random() * 3, col: CRYSTAL_COLS[k.col], ph: Math.random() * TAU });
      }
    }
    for (const m of this.motes) {
      m.age += dt;
      m.x += Math.sin(time * 0.8 + m.ph) * 3 * dt; m.y -= 4 * dt;
      const tw = 0.5 + 0.5 * Math.sin(time * 6 + m.ph * 5);
      ctx.globalAlpha = Math.sin(Math.PI * m.age / m.life) * (0.5 + 0.5 * tw) * (0.6 + 0.4 * night);
      ctx.fillStyle = `rgb(${m.col[0]},${m.col[1]},${m.col[2]})`;
      ctx.fillRect(Math.round(this.sx(v, m.x)), Math.round(this.sy(v, m.y)), 1, 1);
    }
    this.motes = this.motes.filter(m => m.age < m.life);
    const lit = Math.max(0, (night - 0.25) / 0.75);
    if (lit > 0) {
      const cv = this.glowOf([255, 182, 96]);
      for (const p of this.lanterns) {
        const fl = 1 + 0.08 * Math.sin(time * 7.3 + p.seed * 40) + 0.05 * Math.sin(time * 13.1 + p.seed * 17);
        const size = 44 * fl;
        ctx.globalAlpha = 0.55 * lit * Math.min(1, p.w * 1.4);
        ctx.drawImage(cv, Math.round(this.sx(v, p.x) - size / 2), Math.round(this.sy(v, p.y) - size / 2), Math.round(size), Math.round(size));
        ctx.globalAlpha = 0.9 * lit;
        ctx.fillStyle = '#ffe2a8';
        ctx.fillRect(Math.round(this.sx(v, p.x)) - 1, Math.round(this.sy(v, p.y)) - 1, 2, 2);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ------------------------------------------------------------------ ice
  /**
   * Winter ice over the frozen lake: translucent blue-white (the koi stay visible under it), long
   * white cracks and finer ones, air bubbles caught in it, snow drifts, a frosty rim around the
   * holes of open water. Fixed in the world, so pre-rendered per tile and per ice level.
   */
  private drawIce(ctx: CanvasRenderingContext2D, v: View, iceK: number) {
    const lq = Math.round(iceK * 6);
    if (!lq) return;
    this.tiles(ctx, v, this.ice, lq, (tx, ty, T) => this.iceTile(tx, ty, T, lq / 6));
  }

  private iceTile(tx: number, ty: number, T: number, k: number): HTMLCanvasElement | null {
    const x0 = tx * T, y0 = ty * T;
    // region strength on a fine world grid (24 units), so the ice edge follows the lake smoothly
    const G = 24, N = T / G + 1, gw = new Float32Array(N * N);
    let sum = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const gx = tx * (N - 1) + i, gy = ty * (N - 1) + j;
      sum += gw[j * N + i] = this.wc.get('frost', gx * G, gy * G, 'f' + gx + ',' + gy);
    }
    if (sum < 0.2) return null;
    const cv = document.createElement('canvas');
    cv.width = cv.height = T;
    const c = cv.getContext('2d')!;
    const img = c.createImageData(T, T), d = img.data;
    for (let py = 0; py < T; py++) for (let px = 0; px < T; px++) {
      const X = x0 + px, Y = y0 + py, fx = px / G, fy = py / G, ix = Math.floor(fx), iy = Math.floor(fy), ux = fx - ix, uy = fy - iy;
      const i0 = iy * N + ix;
      const reg = (gw[i0] * (1 - ux) + gw[i0 + 1] * ux) * (1 - uy) + (gw[i0 + N] * (1 - ux) + gw[i0 + N + 1] * ux) * uy;
      const edge = reg * k - 0.55 - 0.18 * (vnoise(X / 26, Y / 26, 401) - 0.5);
      if (edge < 0) continue;
      const hole = vnoise(X / 64, Y / 64, 400) - 0.3;
      if (hole < 0) continue;                                         // open water
      let r = 214, g = 232, b = 246, a = 74 + 40 * fbm(X / 40, Y / 40, 405, 2);
      if (hole < 0.035 || edge < 0.04) { r = 240; g = 248; b = 252; a = 190; }           // frosty rim
      const sn = fbm(X / 42, Y / 42, 404, 2);
      if (sn > 0.6) { const t = Math.min(1, (sn - 0.6) / 0.06); r += (248 - r) * t; g += (251 - g) * t; b += (253 - b) * t; a += (226 - a) * t; } // snow drifts
      if (Math.abs(vnoise(X / 24, Y / 24, 402) - 0.5) < 0.016) { r = 250; g = 253; b = 255; a = Math.max(a, 205); }   // long cracks
      else if (Math.abs(vnoise(X / 9, Y / 9, 403) - 0.5) < 0.011) { r = 244; g = 250; b = 255; a = Math.max(a, 140); }
      if (Math.sin((X + Y) * 0.06) > 0.985) a += 40;                                   // sheen
      // air bubbles caught in the ice
      const B = 7, bx = Math.floor(X / B), by = Math.floor(Y / B);
      if (hash2(bx, by, 406) < 0.14) {
        const cx = (bx + 0.3 + 0.4 * hash2(bx, by, 407)) * B, cy = (by + 0.3 + 0.4 * hash2(bx, by, 408)) * B;
        const rr = 0.9 + hash2(bx, by, 409) * 1.4, dd = Math.hypot(X + 0.5 - cx, Y + 0.5 - cy);
        if (dd < rr) { const rim = dd > rr - 0.8; r = 250; g = 253; b = 255; a = rim ? 200 : 120; }
      }
      const kk = (py * T + px) * 4;
      d[kk] = r; d[kk + 1] = g; d[kk + 2] = b; d[kk + 3] = Math.min(255, a);
    }
    c.putImageData(img, 0, 0);
    return cv;
  }

  // ------------------------------------------------------------------ kelp
  /**
   * One kelp = a stipe drifting with the current from its holdfast, with blades alternating along
   * it and gas floats at their base. 'low' draws the part near the floor (dark, bluish), 'high' the
   * part spreading at the surface (golden, two pixels wide), 'shadow' the surface part's shadow.
   */
  private kelp(L: PixelLayer, v: View, time: number, mode: 'low' | 'high') {
    const flow = kelpFlow(time, this.kelpUp);
    // drawn into a layer KELP_PAD pixels larger than the view on each side
    const M = 175, halfW = (v.w / 2 + KELP_PAD) / v.ppu, halfH = (v.h / 2 + KELP_PAD) / v.ppu;
    const left = v.camX - halfW, right = v.camX + halfW, top = v.camY - halfH, bot = v.camY + halfH;
    const c0 = Math.floor((left - M) / KC), c1 = Math.floor((right + M) / KC);
    const r0 = Math.floor((top - M) / KC), r1 = Math.floor((bot + M) / KC);
    const SPLIT = 0.42;
    for (let hy = r0; hy <= r1; hy++) for (let hx = c0; hx <= c1; hx++) {
      const k = kelpAnchor(hx, hy);
      if (!k) continue;
      const w = this.wc.get('kelp', k.x, k.y, 'k' + hx + ',' + hy);
      if (w < 0.3) continue;
      const len = k.len * (0.55 + 0.45 * w);
      const ang = flow + (k.seed - 0.5) * 0.9;
      const dx = Math.cos(ang), dy = Math.sin(ang), px = -dy, py = dx;
      // bent by a passing koi: the holdfast stays put, the stipe curves more and more toward the tip
      const bent = this.bend.get(hx + ',' + hy);
      const bdx = bent?.dx ?? 0, bdy = bent?.dy ?? 0;
      const stir = bent ? Math.min(1.5, Math.hypot(bent.vx, bent.vy) / 25) : 0;
      const ex = k.x + dx * len + bdx, ey = k.y + dy * len + bdy;
      if (Math.max(k.x, ex) + 20 < left || Math.min(k.x, ex) - 20 > right || Math.max(k.y, ey) + 20 < top || Math.min(k.y, ey) - 20 > bot) continue;
      const steps = Math.ceil(len);
      const i0 = mode === 'low' ? 0 : Math.floor(SPLIT * steps), i1 = mode === 'low' ? Math.ceil(SPLIT * steps) : steps;
      for (let i = i0; i <= i1; i++) {
        const u = i / steps, deep = 1 - u;
        const sw = (2 + 10 * u) * Math.sin(time * 0.8 + k.seed * 20 - u * 3.4) * u;
        const wx = k.x + dx * u * len + px * sw + bdx * u * u, wy = k.y + dy * u * len + py * sw + bdy * u * u;
        const sx = this.sx(v, wx) + KELP_PAD, sy = this.sy(v, wy) + KELP_PAD;
        {
          const m = deep * 0.85;
          const cr = STIPE_SURF[0] + (STIPE_DEEP[0] - STIPE_SURF[0]) * m, cg = STIPE_SURF[1] + (STIPE_DEEP[1] - STIPE_SURF[1]) * m, cb = STIPE_SURF[2] + (STIPE_DEEP[2] - STIPE_SURF[2]) * m;
          L.put(sx, sy, cr, cg, cb, 255);
          if (u > SPLIT) L.put(sx + px, sy + py, cr * 0.8, cg * 0.8, cb * 0.8, 255);
        }
        if (i % 8 !== 4 || u < 0.1) continue;
        // a blade, alternating sides, fluttering, longer and wider near the surface
        const side = ((i - 4) / 8) % 2 < 1 ? 1 : -1;
        const bl = 5 + 10 * u * (0.7 + 0.6 * hash2(hx * 31 + i, hy, 191));
        const bw = 0.8 + 1.8 * u;
        // blades flutter harder while the stipe is moving
        const ba = ang + side * (0.7 + 0.28 * (1 + stir * 1.6) * Math.sin(time * 1.1 + i * 0.7 + k.seed * 9) + 0.18 * stir * Math.sin(time * 4.3 + i * 1.3));
        const bx = Math.cos(ba), by = Math.sin(ba);
        const bm = deep * 0.85;
        const br = BLADE_SURF[0] + (BLADE_DEEP[0] - BLADE_SURF[0]) * bm, bgc = BLADE_SURF[1] + (BLADE_DEEP[1] - BLADE_SURF[1]) * bm, bbc = BLADE_SURF[2] + (BLADE_DEEP[2] - BLADE_SURF[2]) * bm;
        // leaf-shaped: round at the base, widest a third along, tapering to a point; lit on one
        // side, a darker midrib, and faint wrinkles across
        const nx = -by, ny = bx;
        for (let t = 1; t <= bl; t++) {
          const f = t / bl, qx = sx + bx * t, qy = sy + by * t;
          const wf = bw * Math.pow(Math.sin(Math.PI * Math.min(1, f * 0.95 + 0.05)), 0.7);
          const wr = 0.94 + 0.08 * Math.sin(t * 1.7 + k.seed * 9);
          for (let o = -Math.round(wf); o <= Math.round(wf); o++) {
            const lt = (0.92 + 0.16 * f) * wr * (o === 0 ? 0.8 : o * side < 0 ? 1.1 : 0.88);
            L.put(qx + nx * o, qy + ny * o, br * lt, bgc * lt, bbc * lt, 255);
          }
        }
        if (u > 0.28) {
          const g = mix(BLADDER, STIPE_DEEP, deep * 0.6);
          L.put(sx + bx, sy + by, g[0] * 1.1, g[1] * 1.1, g[2] * 1.1, 255);
          L.put(sx + bx + 1, sy + by, g[0] * 0.85, g[1] * 0.85, g[2] * 0.85, 255);
          L.put(sx + bx, sy + by + 1, g[0] * 0.85, g[1] * 0.85, g[2] * 0.85, 255);
        }
      }
    }
  }

  /**
   * Kelp pushed by the koi: each koi spine point brushing a stipe pushes it sideways and drags it
   * along with the water it moves; the stipe, anchored at the floor, springs back slowly and sways
   * a few times before it settles (a heavy, supple plant in water).
   */
  private stepBend(v: View, time: number) {
    const dt = this.bendT < 0 ? 0 : Math.min(0.05, Math.max(0, time - this.bendT));
    this.bendT = time;
    if (!dt) return;
    const flow = kelpFlow(time, this.kelpUp);
    const touched = new Set<string>();
    const halfW = v.w / 2 / v.ppu + 200, halfH = v.h / 2 / v.ppu + 200;
    for (const p of this.pushers) {
      if (Math.abs(p.x - v.camX) > halfW || Math.abs(p.y - v.camY) > halfH) continue;
      const reach = 170 + p.r;
      const c0 = Math.floor((p.x - reach) / KC), c1 = Math.floor((p.x + reach) / KC);
      const r0 = Math.floor((p.y - reach) / KC), r1 = Math.floor((p.y + reach) / KC);
      for (let hy = r0; hy <= r1; hy++) for (let hx = c0; hx <= c1; hx++) {
        const k = kelpAnchor(hx, hy);
        if (!k) continue;
        const key = hx + ',' + hy;
        const w = this.wc.get('kelp', k.x, k.y, 'k' + key);
        if (w < 0.3) continue;
        const len = k.len * (0.55 + 0.45 * w);
        const ang = flow + (k.seed - 0.5) * 0.9;
        const s = this.bend.get(key);
        const ex = k.x + Math.cos(ang) * len + (s?.dx ?? 0), ey = k.y + Math.sin(ang) * len + (s?.dy ?? 0);
        // nearest point of the stipe (taken straight from holdfast to tip)
        const sx = ex - k.x, sy = ey - k.y, l2 = sx * sx + sy * sy || 1;
        const t = Math.max(0.08, Math.min(1, ((p.x - k.x) * sx + (p.y - k.y) * sy) / l2));
        const qx = k.x + sx * t, qy = k.y + sy * t;
        const ox = qx - p.x, oy = qy - p.y, d = Math.hypot(ox, oy), R = p.r + 5;
        if (d >= R) continue;
        const b = s ?? { dx: 0, dy: 0, vx: 0, vy: 0 };
        if (!s) this.bend.set(key, b);
        touched.add(key);
        // the deeper the koi goes in, the harder the push; a touch near the tip moves it most
        const pen = (R - d) / R, lever = 0.35 + 0.65 * t;
        const nx = d > 0.01 ? ox / d : -p.vy, ny = d > 0.01 ? oy / d : p.vx;
        // pushed aside until it clears the koi, dragged along by the water it moves; held against a
        // still koi it rests on its flank instead of buzzing (more damping while touching)
        b.vx += ((nx * pen * 160 + p.vx * pen * 2.5) * lever - b.vx * 4 * pen) * dt;
        b.vy += ((ny * pen * 160 + p.vy * pen * 2.5) * lever - b.vy * 4 * pen) * dt;
      }
    }
    for (const [key, b] of this.bend) {
      // a slow spring with little damping: it sways back past its rest a couple of times
      b.vx += (-b.dx * 5 - b.vx * 1.3) * dt;
      b.vy += (-b.dy * 5 - b.vy * 1.3) * dt;
      b.dx += b.vx * dt; b.dy += b.vy * dt;
      const m = Math.hypot(b.dx, b.dy);
      if (m > 45) { b.dx *= 45 / m; b.dy *= 45 / m; }
      if (!touched.has(key) && m < 0.2 && Math.hypot(b.vx, b.vy) < 0.5) this.bend.delete(key);
    }
  }

  // ------------------------------------------------------------------ sakura
  private collectTrees(v: View) {
    const M = 140, halfW = v.w / 2 / v.ppu + M, halfH = v.h / 2 / v.ppu + M;
    const c0 = Math.floor((v.camX - halfW) / SAKURA_CELL), c1 = Math.floor((v.camX + halfW) / SAKURA_CELL);
    const r0 = Math.floor((v.camY - halfH) / SAKURA_CELL), r1 = Math.floor((v.camY + halfH) / SAKURA_CELL);
    for (let hy = r0; hy <= r1; hy++) for (let hx = c0; hx <= c1; hx++) {
      const t = sakuraTree(hx, hy);
      if (!t) continue;
      const key = 's' + hx + ',' + hy;
      const w = this.wc.get('sakura', t.x, t.y, key);
      if (w < 0.25) continue;
      this.trees.push({ x: t.x, y: t.y, w, r: 50 + t.seed * 30, seed: t.seed, key });
    }
  }

  /**
   * Fallen petals on the floor: pink drifts, thick under the crowns, a few strays in between.
   * The carpet is fixed in the world, so it is rendered once per 96-unit tile (and per bloom step)
   * and simply drawn afterwards.
   */
  private carpet = new Map<string, { cv: HTMLCanvasElement | null; lvl: number }>();
  private drawCarpet(ctx: CanvasRenderingContext2D, v: View, bloom: number) {
    const bq = Math.round(bloom * 8);
    if (!bq) return;
    this.tiles(ctx, v, this.carpet, bq, (tx, ty, T) => this.carpetTile(tx, ty, T, bq / 8));
  }

  /**
   * World-fixed overlay tiles (petal carpet, winter ice), so nothing ever flickers:
   * - a visible tile is always built before it is first shown (never a hole popping in);
   * - the ring of tiles just around the view is built ahead, a little each frame, so arriving
   *   in the biome finds them ready;
   * - when the level changes (bloom, ice), the old tile stays on screen until the new one is ready;
   * - only tiles far from the view are forgotten, never the whole cache at once.
   */
  private tiles(ctx: CanvasRenderingContext2D, v: View, cache: Map<string, { cv: HTMLCanvasElement | null; lvl: number }>, lvl: number,
    build: (tx: number, ty: number, T: number) => HTMLCanvasElement | null) {
    const T = 96, halfW = v.w / 2 / v.ppu, halfH = v.h / 2 / v.ppu;
    const c0 = Math.floor((v.camX - halfW) / T), c1 = Math.floor((v.camX + halfW) / T);
    const r0 = Math.floor((v.camY - halfH) / T), r1 = Math.floor((v.camY + halfH) / T);
    const t0 = performance.now();
    for (let ty = r0 - 1; ty <= r1 + 1; ty++) for (let tx = c0 - 1; tx <= c1 + 1; tx++) {
      const key = tx + ',' + ty, e = cache.get(key);
      if (e && e.lvl === lvl) continue;
      const visible = tx >= c0 && tx <= c1 && ty >= r0 && ty <= r1;
      // a visible hole is filled right away; outdated or off-screen tiles wait for spare time
      if (!(visible && !e) && performance.now() - t0 > 3) continue;
      if (e?.cv) releaseCanvas(e.cv);
      const cv = build(tx, ty, T);
      cache.set(key, { cv, lvl });
      diag.count('tile');
      diag.load('tile', !e ? (visible ? 'view' : 'around') : 'stale', { k: key, cv: cv ? cv.width : 0, n: cache.size });
    }
    for (let ty = r0; ty <= r1; ty++) for (let tx = c0; tx <= c1; tx++) {
      const e = cache.get(tx + ',' + ty);
      if (e?.cv) ctx.drawImage(e.cv, Math.round(this.sx(v, tx * T)), Math.round(this.sy(v, ty * T)));
    }
    if (cache.size > 220) {
      for (const k of cache.keys()) {
        const [x, y] = k.split(',').map(Number);
        if (x < c0 - 6 || x > c1 + 6 || y < r0 - 6 || y > r1 + 6) { const cv = cache.get(k)!.cv; if (cv) releaseCanvas(cv); cache.delete(k); diag.load('tile', 'evict', { k }); }
      }
    }
  }

  private carpetTile(tx: number, ty: number, T: number, bloom: number): HTMLCanvasElement | null {
    const x0 = tx * T, y0 = ty * T;
    // region strength at the tile corners (bilinear inside)
    const g00 = this.wc.get('sakura', x0, y0, 'g' + tx + ',' + ty), g10 = this.wc.get('sakura', x0 + T, y0, 'g' + (tx + 1) + ',' + ty);
    const g01 = this.wc.get('sakura', x0, y0 + T, 'g' + tx + ',' + (ty + 1)), g11 = this.wc.get('sakura', x0 + T, y0 + T, 'g' + (tx + 1) + ',' + (ty + 1));
    if (g00 + g10 + g01 + g11 < 0.05) return null;
    const trees: { x: number; y: number; r: number; w: number }[] = [];
    const s0 = Math.floor((x0 - 140) / SAKURA_CELL), s1 = Math.floor((x0 + T + 140) / SAKURA_CELL);
    const q0 = Math.floor((y0 - 140) / SAKURA_CELL), q1 = Math.floor((y0 + T + 140) / SAKURA_CELL);
    for (let hy = q0; hy <= q1; hy++) for (let hx = s0; hx <= s1; hx++) {
      const t = sakuraTree(hx, hy);
      if (t) trees.push({ x: t.x, y: t.y, r: 50 + t.seed * 30, w: this.wc.get('sakura', t.x, t.y, 's' + hx + ',' + hy) });
    }
    const cv = document.createElement('canvas');
    cv.width = cv.height = T;
    const c = cv.getContext('2d')!;
    const img = c.createImageData(T, T), d = img.data;
    const put = (x: number, y: number, col: RGB, l: number) => {
      if (x < 0 || y < 0 || x >= T || y >= T) return;
      const k = (y * T + x) * 4; d[k] = col[0] * l; d[k + 1] = col[1] * l; d[k + 2] = col[2] * l; d[k + 3] = 255;
    };
    const C = 3;
    for (let cy = 0; cy < T / C; cy++) for (let cx = 0; cx < T / C; cx++) {
      const X = x0 + cx * C + 1.5, Y = y0 + cy * C + 1.5;
      const gx = cx * C / T, gy = cy * C / T;
      const reg = (g00 * (1 - gx) + g10 * gx) * (1 - gy) + (g01 * (1 - gx) + g11 * gx) * gy;
      if (reg < 0.04) continue;
      const drift = smoothstep(0.38, 0.7, vnoise(X / 34, Y / 34, 198));
      let dens = reg * (0.06 + 0.7 * drift);
      for (const t of trees) {
        const dd = Math.hypot(X - t.x, Y - t.y);
        if (dd < t.r * 1.3) dens = Math.max(dens, t.w * (0.45 + 0.55 * drift) * smoothstep(t.r * 1.3, t.r * 0.25, dd));
      }
      const wx = Math.floor(X), wy = Math.floor(Y);
      if (hash2(wx, wy, 192) > dens * 0.95 * bloom) continue;
      const px = cx * C + Math.floor(hash2(wx, wy, 193) * 2), py = cy * C + Math.floor(hash2(wx, wy, 194) * 2);
      const col = BED[Math.floor(hash2(wx, wy, 195) * BED.length)], sh = hash2(wx, wy, 196);
      // a petal: two to four pixels, lighter towards the top-left
      put(px, py, col, 1.06);
      put(px + 1, py, col, 0.94);
      if (sh < 0.6) put(px, py + 1, col, 0.9);
      if (sh < 0.3) put(px + 1, py + 1, col, 0.82);
      else if (sh > 0.85) put(px + 2, py, col, 0.88);
    }
    c.putImageData(img, 0, 0);
    return cv;
  }

  /** dappled shadow of a cherry crown: a cluster of soft lobes with light breaking through */
  /**
   * The crown of one tree (cached). A whole grove can come into view at once (a zoomed-out view
   * of the mangrove holds ~70 trees), so only a few new crowns are drawn per frame: the others
   * wait a frame or two. Returns null for a crown not drawn yet.
   */
  private canopyOf(t: Tree): HTMLCanvasElement | null {
    let cv = this.canopy.get(t.key);
    if (cv) {
      // most recently used last, so the oldest crowns are the ones dropped
      this.canopy.delete(t.key); this.canopy.set(t.key, cv);
      return cv;
    }
    if (this.canopyBudget <= 0) return null;
    this.canopyBudget--;
    const R = Math.round(t.r), size = R * 2 + 4, c = size / 2;
    cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const lobes = Array.from({ length: 7 }, (_, i) => {
      const a = hash2(i, 1, t.seed * 1000) * TAU, d = i === 0 ? 0 : R * 0.5 * hash2(i, 2, t.seed * 1000);
      return { x: c + Math.cos(a) * d, y: c + Math.sin(a) * d, r: R * (0.38 + 0.2 * hash2(i, 3, t.seed * 1000)) };
    });
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let m = -1e9;
      for (const l of lobes) m = Math.max(m, l.r - Math.hypot(x - l.x, y - l.y));
      if (m < 0) continue;
      if (m < 6 && hash2(x, y, t.seed * 977) > m / 6) continue;          // dithered, soft edge
      const fleck = vnoise(x / 4 + t.seed * 50, y / 4, 197);
      if (fleck > 0.6) continue;                                          // sun flecks
      const k = (y * size + x) * 4;
      img.data[k] = 10; img.data[k + 1] = 26; img.data[k + 2] = 30; img.data[k + 3] = fleck > 0.52 ? 130 : 255;
    }
    ctx.putImageData(img, 0, 0);
    // drop the least recently seen crowns one by one (never the whole cache: emptying it while
    // more trees than it holds were in view rebuilt every crown on every frame)
    while (this.canopy.size >= 180) { const k = this.canopy.keys().next().value!; releaseCanvas(this.canopy.get(k)!); this.canopy.delete(k); diag.load('crown', 'evict', { k }); }
    this.canopy.set(t.key, cv);
    diag.count('canopy');
    diag.load('crown', 'view', { k: t.key, s: size, n: this.canopy.size });
    return cv;
  }
}
