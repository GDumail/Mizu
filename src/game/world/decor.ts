import { fbm, hash2, mix, smoothstep, TAU, vnoise, type RGB } from '../../core/math';
import type { View } from '../koi/render';
import { biomeAt, KC, kelpAnchor, SAKURA_CELL, sakuraTree, type BiomeId, type BiomeW } from './biomes';
import type { Environment } from './environment';
import { PixelLayer, type Surface } from './surface';
import { CRYSTAL_CELL, CRYSTAL_COLS, crystalCluster, MANGROVE_CELL, mangroveTree, onsenVent, VENT_CELL, VILLAGE_CELL, villageBuilding, villageLanterns } from './lands';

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
      if (this.m.size > 30000) this.m.clear();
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

interface AirPetal { x: number; y: number; z: number; vz: number; vx: number; vy: number; ph: number; col: RGB }
interface Tree { x: number; y: number; w: number; r: number; seed: number; key: string }
interface Puff { x: number; y: number; age: number; life: number; size: number; vx: number; vy: number }
interface Bubble { x: number; y: number; age: number; life: number; vx: number; vy: number }
interface Mote { x: number; y: number; age: number; life: number; col: RGB; ph: number }
type Feat = { x: number; y: number; w: number; seed: number };

/**
 * Living details of the biomes, drawn around the koi:
 * - kelp forests: tall kelp swaying in a slow current, rising from the floor (under the koi) to
 *   spread its golden blades and floats at the surface (over the koi), with their shadows on the
 *   floor and shafts of light slanting through;
 * - sunken cherry trees: a carpet of fallen petals on the floor (spring and summer), the dappled
 *   shadow of the crowns, and petals fluttering down to float on the water.
 */
export class BiomeDecor {
  private bed = new PixelLayer();
  private high = new PixelLayer();
  private wc = new WeightCache();
  private canopy = new Map<string, HTMLCanvasElement>();
  private air: AirPetal[] = [];
  private airAcc = 0;
  /** strongest weight of each biome around the view this frame (cheap gate) */
  private vw = {} as BiomeW;
  private trees: Tree[] = [];
  /** game quality (0-2): lower quality skips the blades' shadows */
  quality = 2;
  private puffs: Puff[] = [];
  private bubbles: Bubble[] = [];
  private motes: Mote[] = [];
  private puffAcc = 0;
  private moteAcc = 0;
  private vents: Feat[] = [];
  private clusters: (Feat & { col: number })[] = [];
  private lanterns: Feat[] = [];
  private glowCv = new Map<string, HTMLCanvasElement>();
  private mangroves: Tree[] = [];
  private ice = new Map<string, HTMLCanvasElement | null>();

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

  private sampleView(v: View) {
    for (const k in this.vw) this.vw[k as BiomeId] = 0;
    const hw = v.w / 2 / v.ppu + 60, hh = v.h / 2 / v.ppu + 60;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const w = biomeAt(v.camX + i * hw, v.camY + j * hh, tmpW, true);
      for (const k in w) { const b = k as BiomeId; if (w[b] > (this.vw[b] ?? 0)) this.vw[b] = w[b]; }
    }
  }

  private sx(v: View, x: number) { return (x - v.camX) * v.ppu + v.w / 2; }
  private sy(v: View, y: number) { return (y - v.camY) * v.ppu + v.h / 2; }

  /** On the floor, under the water: lower kelp, kelp shadows, petal carpet. Drawn right after the floor. */
  drawFloor(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number) {
    this.sampleView(v);
    this.vents = this.vw.onsen > 0.02 ? this.collect(v, VENT_CELL, 40, onsenVent, 'onsen', 'v') : [];
    this.clusters = this.vw.crystal > 0.02 ? this.collect(v, CRYSTAL_CELL, 50, crystalCluster, 'crystal', 'c') : [];
    this.lanterns = [];
    if (this.vw.village > 0.02) for (const b of this.collect(v, VILLAGE_CELL, 40, villageBuilding, 'village', 'h')) for (const p of villageLanterns(b)) this.lanterns.push({ x: p.x, y: p.y, w: b.w, seed: b.seed + p.x * 0.001 });
    this.mangroves = this.vw.mangrove > 0.02
      ? this.collect(v, MANGROVE_CELL, 60, mangroveTree, 'mangrove', 'm').map(t => ({ x: t.x, y: t.y, w: t.w, r: 34 + t.seed * 18, seed: t.seed, key: 'm' + t.x.toFixed(0) + ',' + t.y.toFixed(0) }))
      : [];
    const L = this.bed;
    L.resize(v.w, v.h);
    let any = false;
    if (this.vw.kelp > 0.02) {
      L.clear(); any = true;
      this.kelp(L, v, time, 'shadow');
      this.kelp(L, v, time, 'low');
    }
    this.trees = [];
    if (any) L.flush(ctx);
    const bloom = seasonal(env, [1, 0.8, 0.14, 0]);
    if (this.vw.sakura > 0.02) {
      this.collectTrees(v);
      if (bloom > 0.01) this.drawCarpet(ctx, v, bloom);
    }
  }

  /** Over the koi: kelp spreading at the surface, crowns' shadows. Drawn after the koi. */
  drawHigh(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number) {
    if (this.vw.kelp > 0.02) {
      const L = this.high;
      L.resize(v.w, v.h);
      L.clear();
      this.kelp(L, v, time, 'high');
      L.flush(ctx);
    }
    // winter ice over the frozen lake (over the koi, who swim on beneath it)
    const iceK = seasonal(env, [0, 0, 0, 1]);
    if (this.vw.frost > 0.02 && iceK > 0.05) this.drawIce(ctx, v, iceK);
    // mangrove crowns: evergreen
    if (this.mangroves.length) {
      const sun = (0.35 + 0.65 * env.daylight) * (1 - env.weather.cloud * 0.6);
      for (const t of this.mangroves) {
        const cv = this.canopyOf(t);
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
        const sw = Math.sin(time * 0.4 + t.seed * 9) * 2, sw2 = Math.cos(time * 0.33 + t.seed * 5) * 1.5;
        ctx.globalAlpha = 0.17 * leaf * sun * Math.min(1, t.w * 1.5);
        ctx.drawImage(cv, Math.round(this.sx(v, t.x + 4 + sw) - cv.width / 2), Math.round(this.sy(v, t.y + 6 + sw2) - cv.height / 2));
      }
      ctx.globalAlpha = 1;
    }
  }

  /** Above everything on the water: falling petals, light shafts. Drawn after the lily pads. */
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
    this.hotSprings(ctx, v, env, time, dt, surface);
    // mangrove leaves now and then drop onto the water
    for (const t of this.mangroves) if (Math.random() < dt * 0.12 * t.w) {
      const a = Math.random() * TAU, d = Math.random() * t.r;
      surface.addFloater(t.x + Math.cos(a) * d, t.y + Math.sin(a) * d, 1, Math.random() < 0.5 ? [150, 172, 72] : [196, 178, 74]);
    }
    // ---- light shafts slanting through the kelp
    const k = this.vw.kelp;
    if (k > 0.05 && env.daylight > 0.05) {
      ctx.globalCompositeOperation = 'lighter';
      const n = 5, span = v.w + v.h * 0.6;
      for (let i = 0; i < n; i++) {
        const w = 14 + 22 * hash2(i, 3, 190);
        const x = ((time * (3 + i) + i * span / n) % (span + 120)) - 60 - v.h * 0.3;
        const a = 0.085 * k * env.daylight * (1 - env.weather.cloud * 0.7) * (0.55 + 0.45 * Math.sin(time * 0.37 + i * 2.3));
        const g = ctx.createLinearGradient(x, 0, x + w, 0);
        g.addColorStop(0, 'rgba(230,240,190,0)');
        g.addColorStop(0.5, `rgba(230,240,190,${a.toFixed(3)})`);
        g.addColorStop(1, 'rgba(230,240,190,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(x, 0); ctx.lineTo(x + w, 0); ctx.lineTo(x + w + v.h * 0.45, v.h); ctx.lineTo(x + v.h * 0.45, v.h);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  // ------------------------------------------------------------------ hot springs, crystals, lanterns
  /**
   * Hot springs: bubbles stream up from every vent and pop in tiny rings at the surface, the vents
   * boil in slow ripples, and wisps of steam rise and drift with the wind (thicker when it's cold).
   */
  private hotSprings(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number, dt: number, surface: Surface) {
    for (const vt of this.vents) {
      if (Math.random() < dt * 7 * vt.w) {
        const a = Math.random() * TAU, sp = 2 + Math.random() * 4;
        this.bubbles.push({ x: vt.x + (Math.random() - 0.5) * 3, y: vt.y + (Math.random() - 0.5) * 3, age: 0, life: 0.6 + Math.random() * 0.9, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp });
      }
      if (Math.random() < dt * 0.7 * vt.w) surface.ripple(vt.x, vt.y, 5 + Math.random() * 5, 0.55, 1.4);
      if (Math.random() < dt * 1.3 * vt.w) this.puffs.push({ x: vt.x, y: vt.y, age: 0, life: 4 + Math.random() * 3, size: 8 + Math.random() * 6, vx: 0, vy: 0 });
    }
    if (this.vw.onsen > 0.05) {
      this.puffAcc += dt * 2.5 * this.vw.onsen;
      while (this.puffAcc > 1) {
        this.puffAcc--;
        const x = v.camX + (Math.random() - 0.5) * v.w / v.ppu * 1.2, y = v.camY + (Math.random() - 0.5) * v.h / v.ppu * 1.2;
        if (biomeAt(x, y, tmpW, true).onsen > 0.5) this.puffs.push({ x, y, age: 0, life: 5 + Math.random() * 4, size: 14 + Math.random() * 10, vx: 0, vy: 0 });
      }
    }
    if (this.bubbles.length) {
      const L = this.high;
      L.resize(v.w, v.h);
      L.clear();
      for (const b of this.bubbles) {
        b.age += dt; b.x += b.vx * dt; b.y += b.vy * dt;
        const x = this.sx(v, b.x), y = this.sy(v, b.y), u = b.age / b.life;
        const a = 220 * Math.min(1, u * 4);
        L.put(x, y, 232, 255, 250, a);
        if (u > 0.55) { L.put(x + 1, y, 200, 240, 236, a * 0.6); L.put(x, y + 1, 200, 240, 236, a * 0.6); }
        if (b.age >= b.life && Math.random() < 0.35) surface.ripple(b.x, b.y, 2 + Math.random() * 2, 0.5, 0.7);
      }
      this.bubbles = this.bubbles.filter(b => b.age < b.life);
      if (this.bubbles.length > 300) this.bubbles.splice(0, this.bubbles.length - 300);
      L.flush(ctx);
    }
    if (this.puffs.length) {
      const cold = seasonal(env, [0.2, 0, 0.35, 1]);
      const thick = 0.3 + 0.18 * cold + 0.1 * (1 - env.daylight);
      const cv = this.glowOf([244, 250, 248]);
      for (const p of this.puffs) {
        p.age += dt;
        p.vx += (surface.wind.x * 5 - p.vx) * dt * 0.5; p.vy += (surface.wind.y * 5 - 3 - p.vy) * dt * 0.5;
        p.x += p.vx * dt; p.y += p.vy * dt;
        const u = p.age / p.life, size = p.size * (1 + u * 3.2);
        ctx.globalAlpha = thick * Math.sin(Math.PI * Math.min(1, u)) ** 1.5;
        const x = this.sx(v, p.x) + Math.sin(time * 0.7 + p.life * 3) * 2, y = this.sy(v, p.y);
        ctx.drawImage(cv, Math.round(x - size / 2), Math.round(y - size / 2), Math.round(size), Math.round(size));
      }
      ctx.globalAlpha = 1;
      this.puffs = this.puffs.filter(p => p.age < p.life);
      if (this.puffs.length > 160) this.puffs.splice(0, this.puffs.length - 160);
    }
  }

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
    const T = 96, lq = Math.round(iceK * 6);
    if (!lq) return;
    const halfW = v.w / 2 / v.ppu, halfH = v.h / 2 / v.ppu;
    const c0 = Math.floor((v.camX - halfW) / T), c1 = Math.floor((v.camX + halfW) / T);
    const r0 = Math.floor((v.camY - halfH) / T), r1 = Math.floor((v.camY + halfH) / T);
    let built = 0;
    for (let ty = r0; ty <= r1; ty++) for (let tx = c0; tx <= c1; tx++) {
      const key = tx + ',' + ty + ',' + lq;
      let cv = this.ice.get(key);
      if (cv === undefined) {
        if (built >= 2) continue;
        built++;
        cv = this.iceTile(tx, ty, T, lq / 6);
        if (this.ice.size > 160) this.ice.clear();
        this.ice.set(key, cv);
      }
      if (cv) ctx.drawImage(cv, Math.round(this.sx(v, tx * T)), Math.round(this.sy(v, ty * T)));
    }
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
  private kelp(L: PixelLayer, v: View, time: number, mode: 'low' | 'high' | 'shadow') {
    const flow = 0.7 + 0.5 * Math.sin(time * 0.031);
    const M = 175, halfW = v.w / 2 / v.ppu, halfH = v.h / 2 / v.ppu;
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
      const ex = k.x + dx * len, ey = k.y + dy * len;
      if (Math.max(k.x, ex) + 20 < left || Math.min(k.x, ex) - 20 > right || Math.max(k.y, ey) + 20 < top || Math.min(k.y, ey) - 20 > bot) continue;
      const steps = Math.ceil(len);
      const i0 = mode === 'low' ? 0 : Math.floor(SPLIT * steps), i1 = mode === 'low' ? Math.ceil(SPLIT * steps) : steps;
      const sh = mode === 'shadow';
      for (let i = i0; i <= i1; i++) {
        const u = i / steps, deep = 1 - u;
        const sw = (2 + 10 * u) * Math.sin(time * 0.8 + k.seed * 20 - u * 3.4) * u;
        const wx = k.x + dx * u * len + px * sw, wy = k.y + dy * u * len + py * sw;
        const sx = this.sx(v, wx), sy = this.sy(v, wy);
        if (sh) L.put(sx + 6, sy + 8, 8, 26, 24, 80);
        else {
          const col = mix(STIPE_SURF, STIPE_DEEP, deep * 0.85);
          L.put(sx, sy, col[0], col[1], col[2], 255);
          if (u > SPLIT) L.put(sx + px, sy + py, col[0] * 0.8, col[1] * 0.8, col[2] * 0.8, 255);
        }
        if (i % 8 !== 4 || u < 0.1 || (sh && this.quality < 2)) continue;
        // a blade, alternating sides, fluttering, longer and wider near the surface
        const side = ((i - 4) / 8) % 2 < 1 ? 1 : -1;
        const bl = 5 + 10 * u * (0.7 + 0.6 * hash2(hx * 31 + i, hy, 191));
        const bw = 0.8 + 1.8 * u;
        const ba = ang + side * (0.7 + 0.28 * Math.sin(time * 1.1 + i * 0.7 + k.seed * 9));
        const bx = Math.cos(ba), by = Math.sin(ba);
        const bcol = mix(BLADE_SURF, BLADE_DEEP, deep * 0.85);
        // leaf-shaped: round at the base, widest a third along, tapering to a point; lit on one
        // side, a darker midrib, and faint wrinkles across
        const nx = -by, ny = bx;
        for (let t = 1; t <= bl; t++) {
          const f = t / bl, qx = sx + bx * t, qy = sy + by * t;
          const wf = bw * Math.pow(Math.sin(Math.PI * Math.min(1, f * 0.95 + 0.05)), 0.7);
          const wr = 0.94 + 0.08 * Math.sin(t * 1.7 + k.seed * 9);
          for (let o = -Math.round(wf); o <= Math.round(wf); o++) {
            if (sh) { L.put(qx + nx * o + 6, qy + ny * o + 8, 8, 26, 24, 60); continue; }
            const lt = (0.92 + 0.16 * f) * wr * (o === 0 ? 0.8 : o * side < 0 ? 1.1 : 0.88);
            L.put(qx + nx * o, qy + ny * o, bcol[0] * lt, bcol[1] * lt, bcol[2] * lt, 255);
          }
        }
        if (!sh && u > 0.28) {
          const g = mix(BLADDER, STIPE_DEEP, deep * 0.6);
          L.put(sx + bx, sy + by, g[0] * 1.1, g[1] * 1.1, g[2] * 1.1, 255);
          L.put(sx + bx + 1, sy + by, g[0] * 0.85, g[1] * 0.85, g[2] * 0.85, 255);
          L.put(sx + bx, sy + by + 1, g[0] * 0.85, g[1] * 0.85, g[2] * 0.85, 255);
        }
      }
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
  private carpet = new Map<string, HTMLCanvasElement | null>();
  private drawCarpet(ctx: CanvasRenderingContext2D, v: View, bloom: number) {
    const T = 96, bq = Math.round(bloom * 8);
    if (!bq) return;
    const halfW = v.w / 2 / v.ppu, halfH = v.h / 2 / v.ppu;
    const c0 = Math.floor((v.camX - halfW) / T), c1 = Math.floor((v.camX + halfW) / T);
    const r0 = Math.floor((v.camY - halfH) / T), r1 = Math.floor((v.camY + halfH) / T);
    let built = 0;
    for (let ty = r0; ty <= r1; ty++) for (let tx = c0; tx <= c1; tx++) {
      const key = tx + ',' + ty + ',' + bq;
      let cv = this.carpet.get(key);
      if (cv === undefined) {
        if (built >= 2) continue;                       // a couple of tiles per frame at most
        built++;
        cv = this.carpetTile(tx, ty, T, bq / 8);
        if (this.carpet.size > 160) this.carpet.clear();
        this.carpet.set(key, cv);
      }
      if (cv) ctx.drawImage(cv, Math.round(this.sx(v, tx * T)), Math.round(this.sy(v, ty * T)));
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
  private canopyOf(t: Tree): HTMLCanvasElement {
    let cv = this.canopy.get(t.key);
    if (cv) return cv;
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
    if (this.canopy.size > 60) this.canopy.clear();
    this.canopy.set(t.key, cv);
    return cv;
  }
}
