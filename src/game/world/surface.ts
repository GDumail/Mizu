import { diag } from '../../core/diag';
import { clamp, hash2, mix, mulberry32, TAU, type RGB } from '../../core/math';
import type { View } from '../koi/render';
import type { Environment } from './environment';
import { CHUNK } from './pond';
import { biomeAt, PAD_MUL, streamFlow, weighted, type BiomeW } from './biomes';

/**
 * Screen-size pixel buffer for cheap per-pixel effects. It keeps the box around what was drawn
 * since the last clear: clearing, uploading and drawing only touch that box (a few petals or
 * sparkles no longer cost a whole screen's upload), and an empty layer costs nothing.
 */
/** hands a canvas's pixels back right away (instead of whenever it is garbage collected) */
export function releaseCanvas(cv: HTMLCanvasElement) { cv.width = cv.height = 0; }

export class PixelLayer {
  canvas = document.createElement('canvas');
  ctx = this.canvas.getContext('2d')!;
  img!: ImageData;
  buf!: Uint32Array;
  w = 0; h = 0;
  // the box drawn into since the last clear (x1 < x0: nothing)
  private x0 = 1 << 30; private y0 = 1 << 30; private x1 = -1; private y1 = -1;
  resize(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    this.w = this.canvas.width = w; this.h = this.canvas.height = h;
    this.img = this.ctx.createImageData(w, h);
    this.buf = new Uint32Array(this.img.data.buffer);
    this.x0 = this.y0 = 1 << 30; this.x1 = this.y1 = -1;
  }
  clear() {
    if (this.x1 < this.x0) return;
    const W = this.w, x0 = this.x0, x1 = this.x1 + 1;
    if (x0 === 0 && x1 === W) this.buf.fill(0, this.y0 * W, (this.y1 + 1) * W);
    else for (let y = this.y0; y <= this.y1; y++) this.buf.fill(0, y * W + x0, y * W + x1);
    this.x0 = this.y0 = 1 << 30; this.x1 = this.y1 = -1;
  }
  /** alpha-over a pixel (little-endian ABGR) */
  put(x: number, y: number, r: number, g: number, b: number, a: number) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    if (x < this.x0) this.x0 = x; if (x > this.x1) this.x1 = x;
    if (y < this.y0) this.y0 = y; if (y > this.y1) this.y1 = y;
    // over-bright colours clamp instead of wrapping around (300 & 255 would turn red into green)
    if (r > 255) r = 255; if (g > 255) g = 255; if (b > 255) b = 255; if (a > 255) a = 255;
    const i = y * this.w + x;
    // opaque: simply replaces what was there
    if (a >= 255) { this.buf[i] = (0xff000000 | (b & 255) << 16 | (g & 255) << 8 | (r & 255)) >>> 0; return; }
    const old = this.buf[i];
    const oa = old >>> 24;
    if (oa === 0) { this.buf[i] = ((a & 255) << 24 | (b & 255) << 16 | (g & 255) << 8 | (r & 255)) >>> 0; return; }
    const t = a / 255;
    const or = old & 255, og = (old >> 8) & 255, ob = (old >> 16) & 255;
    const na = Math.min(255, oa + a * (1 - oa / 255));
    this.buf[i] = ((na & 255) << 24 | ((ob + (b - ob) * t) & 255) << 16 | ((og + (g - og) * t) & 255) << 8 | ((or + (r - or) * t) & 255)) >>> 0;
  }
  /** the box drawn into since the last clear, or null */
  get box(): { x: number; y: number; w: number; h: number } | null {
    return this.x1 < this.x0 ? null : { x: this.x0, y: this.y0, w: this.x1 - this.x0 + 1, h: this.y1 - this.y0 + 1 };
  }
  /** puts what was drawn into the layer's own canvas (to draw it later with `drawTo`) */
  upload() {
    if (this.x1 < this.x0) return;
    this.ctx.putImageData(this.img, 0, 0, this.x0, this.y0, this.x1 - this.x0 + 1, this.y1 - this.y0 + 1);
  }
  /** draws the uploaded layer (its drawn box only), moved by (dx, dy) */
  drawTo(ctx: CanvasRenderingContext2D, dx = 0, dy = 0) {
    if (this.x1 < this.x0) return;
    const x = this.x0, y = this.y0, w = this.x1 - x + 1, h = this.y1 - y + 1;
    ctx.drawImage(this.canvas, x, y, w, h, x + dx, y + dy, w, h);
  }
  flush(ctx: CanvasRenderingContext2D) {
    this.upload();
    this.drawTo(ctx);
  }
}

interface Ripple { x: number; y: number; r: number; max: number; life: number; age: number; str: number }
interface Floater { x: number; y: number; vx: number; vy: number; rot: number; vr: number; age: number; life: number; kind: 0 | 1; col: RGB; size: number; fx?: number; fy?: number; fs?: number; ft?: number; stuck?: number }
interface Bubble { x: number; y: number; age: number; life: number; size: number; ph: number }

/** radial profile of a ripple around its crest (u = distance - radius, from -6 to 3, step 0.1):
 *  a bright crest, a trough just inside it and a fainter second ring */
const RIPPLE_LUT = Float32Array.from({ length: 91 }, (_, i) => {
  const u = i / 10 - 6;
  return Math.exp(-((u / (u < 0 ? 3.2 : 1.6)) ** 2)) * Math.cos(u * 1.9);
});
/** world position (it falls through the pond's air, not across the screen) */
interface Flake { x: number; y: number; y0: number; vy: number; ph: number; land: number; s: number }
/** a raindrop falling toward its landing spot (world coordinates), seen as a slanted streak */
interface Drop { wx: number; wy: number; t: number; dur: number; fall: number }
interface Streak { x: number; y: number; life: number }

/** snowflake sprites: six-armed crystals, 5x5 and 7x7 pixels */
const toPts = (rows: string[]) => rows.flatMap((r, y) => [...r].flatMap((ch, x) => (ch === 'x' ? [[x, y] as [number, number]] : [])));
const FLAKE_SMALL = toPts(['x.x.x', '.xxx.', 'xx.xx', '.xxx.', 'x.x.x']);
const FLAKE_BIG = toPts(['x..x..x', '.x.x.x.', '..xxx..', 'xxx.xxx', '..xxx..', '.x.x.x.', 'x..x..x']);
interface Fly { x: number; y: number; ph: number; sp: number }
/** one point of a Kelvin-style V wake: born at the koi's head, drifting sideways and back */
interface WakeDot { x: number; y: number; vx: number; vy: number; age: number; life: number; a: number; sp: number }
/** short-lived foam speck churned up behind the tail */
interface Foam { x: number; y: number; vx: number; vy: number; age: number; life: number; a: number }
/** a curved transverse wave crest trailing behind the koi (Kelvin wake) */
interface Arc { x: number; y: number; bx: number; by: number; r: number; vr: number; age: number; life: number; a: number }

/** vivid pink lotus used on many lily pads in spring and summer */
const PINK_LOTUS: RGB = [246, 118, 172];

const PETAL: RGB[] = [[252, 200, 214], [247, 184, 204], [255, 226, 234]];
const LEAF: RGB[] = [[226, 120, 52], [204, 78, 46], [236, 178, 60], [176, 96, 50]];

export class Surface {
  layer = new PixelLayer();
  ripples: Ripple[] = [];
  floaters: Floater[] = [];
  bubbles: Bubble[] = [];
  /** lily pads on screen (x, y, radius), set by the game: floating leaves pile up against them */
  pads: { x: number; y: number; r: number }[] = [];
  private hf = new Float32Array(0);
  private touched = new Int32Array(0);
  flakes: Flake[] = [];
  streaks: Streak[] = [];
  flies: Fly[] = [];
  wakes: WakeDot[] = [];
  foam: Foam[] = [];
  arcs: Arc[] = [];
  private rainAcc = 0;
  drops: Drop[] = [];
  /** horizontal slant of the falling rain, re-rolled every time a shower starts */
  private rainSlant = 0.3;
  private raining = false;
  /** horizontal slant of the falling snow, re-rolled every time a snowfall starts */
  private snowSlant = 0;
  private snowing = false;
  private floatAcc = 0;
  private flakeAcc = 0;
  wind = { x: 1, y: 0.3, a: 0 };
  /** meditation calms the water: fewer, softer rain rings */
  calm = 0;
  /** under a roof (the crystal cave): no rain or snow falls on the water there, 0..1 */
  shelter = 0;
  private view: View | null = null;
  onDrop?: () => void;

  /**
   * Emits a pair of wake dots at the koi's head. Emitted continuously as the koi moves, the dots
   * spread outward and backward and draw the two arms of a V that opens behind it; faster koi leave
   * longer, brighter, wider wakes.
   */
  wake(x: number, y: number, heading: number, speed: number, len: number, strength: number) {
    if (strength <= 0.02) return;
    if (this.wakes.length > 1400) this.wakes.splice(0, 2);
    const dx = Math.cos(heading), dy = Math.sin(heading);
    const px = -dy, py = dx;
    const spread = len * (0.18 + 0.55 * speed);
    const back = len * 0.05;
    for (const side of [-1, 1]) {
      const ox = px * side * len * 0.13, oy = py * side * len * 0.13; // at the flank of the head
      this.wakes.push({
        x: x + ox, y: y + oy,
        vx: px * side * spread - dx * back, vy: py * side * spread - dy * back,
        age: 0, life: 1 + 1.3 * speed, a: strength, sp: speed,
      });
    }
  }

  /** foam churned behind the tail */
  churn(x: number, y: number, heading: number, speed: number, len: number, strength: number) {
    if (this.foam.length > 500) this.foam.shift();
    const a = heading + Math.PI + (Math.random() - 0.5) * 1.2;
    const v = len * (0.2 + Math.random() * 0.5) * speed;
    this.foam.push({ x: x + (Math.random() - 0.5) * len * 0.08, y: y + (Math.random() - 0.5) * len * 0.08, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: 0.5 + Math.random() * 0.8, a: strength });
  }

  /** transverse crest: a curved line behind the koi that widens and fades */
  crest(x: number, y: number, heading: number, speed: number, len: number, strength: number) {
    if (this.arcs.length > 60) this.arcs.shift();
    this.arcs.push({ x, y, bx: -Math.cos(heading), by: -Math.sin(heading), r: len * 0.12, vr: len * (0.25 + 0.35 * speed), age: 0, life: 1 + 0.6 * speed, a: strength });
  }

  /** a few air bubbles reaching the surface around (x, y) */
  bubble(x: number, y: number, n: number, spread: number) {
    for (let i = 0; i < n && this.bubbles.length < 220; i++) {
      const a = Math.random() * TAU, d = Math.random() * spread;
      this.bubbles.push({ x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, age: -Math.random() * 0.35, life: 0.5 + Math.random() * 0.9, size: Math.random() < 0.3 ? 2 : 1, ph: Math.random() * TAU });
    }
  }

  /** something lands on the water and floats (a petal, a leaf) */
  addFloater(x: number, y: number, kind: 0 | 1, col: RGB) {
    if (this.floaters.length >= 200) return;
    this.floaters.push({ x, y, vx: 0, vy: 0, rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 0.4, age: 0, life: 30 + Math.random() * 30, kind, col, size: 0 });
    this.ripple(x, y, 3.5, 0.6, 1.2);
  }

  ripple(x: number, y: number, max: number, str = 1, life = 1.6) {
    if (this.ripples.length > 260) this.ripples.shift();
    this.ripples.push({ x, y, r: 0, max, life, age: 0, str });
  }

  update(dt: number, v: View, env: Environment, time: number) {
    const w = env.weather;
    this.wind.a += dt * 0.02;
    this.wind.x = Math.cos(this.wind.a) * (0.6 + w.storm * 1.2);
    this.wind.y = Math.sin(this.wind.a * 0.7) * 0.4 + 0.25;
    const viewW = v.w / v.ppu, viewH = v.h / v.ppu;
    const x0 = v.camX - viewW / 2, y0 = v.camY - viewH / 2;

    // rain drops → ripples
    if (!this.raining && w.rain > 0.03) { this.raining = true; this.rainSlant = (Math.random() * 2 - 1) * 0.55; }
    else if (this.raining && w.rain < 0.01) this.raining = false;
    const rainRate = w.rain * (110 + 200 * w.storm) * (viewW * viewH) / 90000 * (1 - this.calm * 0.6) * (1 - this.shelter);
    this.rainAcc += rainRate * dt;
    while (this.rainAcc > 1) {
      this.rainAcc--;
      // aim a little above the view too, so drops keep streaming in from the top edge
      const tx = x0 + Math.random() * viewW, ty = y0 - viewH * 0.1 + Math.random() * viewH * 1.1;
      if (this.drops.length < 500) this.drops.push({ wx: tx, wy: ty, t: 0, dur: 0.22 + Math.random() * 0.14, fall: 40 + Math.random() * 50 });
      else this.ripple(tx, ty, 5 + Math.random() * 8, 0.7 + Math.random() * 0.3, 0.9 + Math.random() * 0.6);
    }
    for (const d of this.drops) {
      d.t += dt;
      if (d.t >= d.dur) {
        this.ripple(d.wx, d.wy, 5 + Math.random() * 8, 0.7 + Math.random() * 0.3, 0.9 + Math.random() * 0.6);
        if (Math.random() < 0.08) this.onDrop?.();
      }
    }
    this.drops = this.drops.filter(d => d.t < d.dur);
    this.view = v;

    // floating petals / leaves
    const fl = w.sakura + w.leaves;
    this.floatAcc += fl * dt * 1.6 * (viewW * viewH) / 90000;
    while (this.floatAcc > 1 && this.floaters.length < 160) {
      this.floatAcc--;
      const leaf = Math.random() * fl < w.leaves;
      const x = x0 + Math.random() * viewW, y = y0 + Math.random() * viewH;
      this.floaters.push({ x, y, vx: 0, vy: 0, rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 0.4, age: 0, life: 40 + Math.random() * 40, kind: leaf ? 1 : 0, col: leaf ? LEAF[(Math.random() * 4) | 0] : PETAL[(Math.random() * 3) | 0], size: leaf ? 1 : 0 });
      this.ripple(x, y, 3.5, 0.6, 1.2);
    }
    const psx = (x: number) => (x - v.camX) * v.ppu + v.w / 2, psy = (y: number) => (y - v.camY) * v.ppu + v.h / 2;
    for (const f of this.floaters) {
      f.age += dt;
      // the current carries them (looked up now and then), the wind nudges them elsewhere
      f.ft = (f.ft ?? 0) - dt;
      if (f.ft <= 0) {
        f.ft = 0.4 + Math.random() * 0.3;
        f.fs = biomeAt(f.x, f.y, {} as BiomeW).stream;
        if (f.fs > 0.05) { const [fx, fy] = streamFlow(f.x, f.y); f.fx = fx; f.fy = fy; } else { f.fx = 0; f.fy = 0; }
      }
      const s = f.fs ?? 0;
      const tx = this.wind.x * 3 * (1 - s) + (f.fx ?? 0) * 34 * s, ty = this.wind.y * 3 * (1 - s) + (f.fy ?? 0) * 34 * s;
      f.vx += (tx - f.vx) * dt * 0.6;
      f.vy += (ty - f.vy) * dt * 0.6;
      f.vr += ((s > 0.1 ? (f.fx ?? 0) * 0.8 : 0) - f.vr * 0.2) * dt;           // spin in the current
      // a pad in the way: the leaf rests against its rim (and others pile up behind it)
      const x = psx(f.x), y = psy(f.y);
      for (const p of this.pads) {
        const dx = x - p.x, dy = y - p.y, d = Math.hypot(dx, dy);
        if (d < p.r + 1.5 && d > 0.01) {
          const push = (p.r + 1.5 - d) / v.ppu;
          f.x += dx / d * push; f.y += dy / d * push;
          const into = f.vx * dx / d + f.vy * dy / d;
          if (into < 0) { f.vx -= into * dx / d; f.vy -= into * dy / d; }
          f.vx *= 1 - dt * 3; f.vy *= 1 - dt * 3; f.vr *= 1 - dt * 3;
          f.stuck = 1;
        }
      }
      f.x += f.vx * dt; f.y += f.vy * dt; f.rot += f.vr * dt;
    }
    this.floaters = this.floaters.filter(f => f.age < f.life && Math.abs(f.x - v.camX) < viewW && Math.abs(f.y - v.camY) < viewH);
    for (const b of this.bubbles) {
      b.age += dt;
      if (b.age >= b.life && Math.random() < 0.5) this.ripple(b.x, b.y, 1.5 + b.size, 0.45, 0.6);
    }
    this.bubbles = this.bubbles.filter(b => b.age < b.life);

    // snow: falls like the rain, top to bottom with a slant of its own for each snowfall, only slower,
    // and drifting a little; in the pond's coordinates, so the koi swims past it instead of dragging it along
    if (!this.snowing && w.snow > 0.03) { this.snowing = true; this.snowSlant = (Math.random() * 2 - 1) * 0.45; }
    else if (this.snowing && w.snow < 0.01) this.snowing = false;
    const z = v.zoom ?? 1; // the same density and speed on screen at any zoom
    this.flakeAcc += w.snow * dt * 170 * (v.w * v.h * z * z) / 60000 * (1 - this.shelter);
    while (this.flakeAcc > 1) {
      this.flakeAcc--;
      // flakes appear anywhere (fading in) and settle after a short fall, so the whole view gets the same snow
      const fy = y0 - 20 + Math.random() * (viewH + 20);
      this.flakes.push({ x: x0 - 20 + Math.random() * (viewW + 40), y: fy, y0: fy, vy: (10 + Math.random() * 14 + w.snow * 10) / z, ph: Math.random() * TAU, land: fy + 25 + Math.random() * 90, s: Math.random() < 0.35 ? 2 : 1 });
    }
    for (const f of this.flakes) { f.y += f.vy * dt; f.x += (f.vy * this.snowSlant + Math.sin(time * 1.3 + f.ph) * 4) * dt; }
    this.flakes = this.flakes.filter(f => f.y < f.land && Math.abs(f.x - v.camX) < viewW && Math.abs(f.y - v.camY) < viewH);

    for (const s of this.streaks) s.life -= dt;
    this.streaks = this.streaks.filter(s => s.life > 0);

    for (const w of this.wakes) {
      w.age += dt;
      const k = 1 - dt * 1.4; // the spreading slows down like real water
      w.vx *= k; w.vy *= k;
      w.x += w.vx * dt; w.y += w.vy * dt;
    }
    this.wakes = this.wakes.filter(w => w.age < w.life);
    for (const f of this.foam) { f.age += dt; f.vx *= 1 - dt * 2.5; f.vy *= 1 - dt * 2.5; f.x += f.vx * dt; f.y += f.vy * dt; }
    this.foam = this.foam.filter(f => f.age < f.life);
    for (const c of this.arcs) { c.age += dt; c.r += c.vr * dt; c.vr *= 1 - dt * 0.8; }
    this.arcs = this.arcs.filter(c => c.age < c.life);

    for (const r of this.ripples) { r.age += dt; r.r = r.max * (1 - Math.pow(1 - clamp(r.age / r.life, 0, 1), 2)); }
    this.ripples = this.ripples.filter(r => r.age < r.life);

  }

  draw(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number) {
    const L = this.layer;
    L.resize(v.w, v.h);
    L.clear();
    const sx = (x: number) => (x - v.camX) * v.ppu + v.w / 2;
    const sy = (y: number) => (y - v.camY) * v.ppu + v.h / 2;
    const day = env.daylight;

    // sun glints on calm water
    const glint = day * (1 - env.weather.cloud) * (1 - env.weather.fog);
    if (glint > 0.05) {
      const n = Math.floor(v.w * v.h / 900 * glint);
      for (let i = 0; i < n; i++) {
        const cx = Math.floor(v.camX * v.ppu / 6) + i * 7;
        const gx = hash2(i, Math.floor(time * 0.8 + i * 0.37), 1) * v.w;
        const gy = hash2(i, Math.floor(time * 0.8 + i * 0.37), 2) * v.h;
        const ph = (time * 0.8 + i * 0.37) % 1;
        const a = Math.sin(ph * Math.PI) * 160 * glint;
        L.put(gx - (cx % 1), gy, 255, 255, 250, a);
        if (ph > 0.3 && ph < 0.7) { L.put(gx - 1, gy, 255, 255, 250, a * 0.45); L.put(gx + 1, gy, 255, 255, 250, a * 0.45); }
      }
    }

    // transverse crests: soft curved lines behind the koi, between the two arms
    for (const c of this.arcs) {
      const f = 1 - c.age / c.life;
      const a = 70 * c.a * f * f;
      if (a < 3) continue;
      const R = c.r * v.ppu;
      const cx = sx(c.x), cy = sy(c.y);
      const base = Math.atan2(c.by, c.bx);
      const span = 0.75; // ±43° around straight behind
      const n = Math.max(6, Math.ceil(R * span * 2));
      for (let i = 0; i <= n; i++) {
        const t = i / n, ang = base - span + t * span * 2;
        const edge = Math.sin(t * Math.PI); // fades toward the arm ends
        L.put(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R, 228, 246, 246, a * edge);
      }
    }

    // churned foam right behind the tail
    for (const fo of this.foam) {
      const f = 1 - fo.age / fo.life;
      const a = 150 * fo.a * f;
      if (a < 3) continue;
      const x = sx(fo.x), y = sy(fo.y);
      L.put(x, y, 245, 252, 252, a);
      if (f > 0.6) L.put(x + 1, y, 245, 252, 252, a * 0.4);
    }

    // V wake arms: thick bright crest near the koi that thins out, with a darker trough behind it
    for (const w of this.wakes) {
      const f = 1 - w.age / w.life;
      const a = 210 * w.a * Math.pow(f, 1.5);
      if (a < 3) continue;
      const x = sx(w.x), y = sy(w.y);
      const sp = Math.hypot(w.vx, w.vy) || 1;
      const ux = w.vx / sp, uy = w.vy / sp; // outward drift direction
      // trough: a faint shadow on the inner side of the crest
      L.put(x - ux * 2, y - uy * 2, 18, 70, 78, a * 0.28);
      // crest body: 1-3 px thick depending on speed and age
      const thick = 1 + Math.round(2 * f * Math.min(1, w.sp) * w.a);
      for (let k = 0; k < thick; k++) L.put(x + ux * k, y + uy * k, 236, 250, 250, a * (1 - k * 0.3));
      // trailing tail along the arm and a rare sparkle on the crest
      L.put(x - ux * 0.8, y - uy * 0.8, 236, 250, 250, a * 0.45);
      if (f > 0.5 && hash2(Math.round(w.x), Math.round(w.y), Math.floor(time * 6)) > 0.97) L.put(x + ux * thick, y + uy * thick, 255, 255, 255, 230);
    }

    // ripples: summed as waves on a height field, so crossing rings really interfere (brighter
    // where two crests meet, cancelling where a crest meets a trough), lit from the top-left
    const W = v.w, H = v.h;
    if (this.hf.length !== W * H) { this.hf = new Float32Array(W * H); this.touched = new Int32Array(W * H); }
    const hf = this.hf, tch = this.touched;
    let nt = 0;
    for (const r of this.ripples) {
      const R = r.r * v.ppu;
      const amp = (1 - r.age / r.life) * r.str;
      const cx = sx(r.x), cy = sy(r.y);
      if (cx < -R - 4 || cy < -R - 4 || cx > W + R + 4 || cy > H + R + 4) continue;
      if (R < 0.8) { L.put(cx, cy, 236, 250, 250, 150 * amp); continue; }
      const rin = Math.max(0, R - 6), rout = R + 3;
      const y0 = Math.max(0, Math.floor(cy - rout)), y1 = Math.min(H - 1, Math.ceil(cy + rout));
      for (let y = y0; y <= y1; y++) {
        const dy = (y + 0.5 - cy) / 0.92;
        const o2 = rout * rout - dy * dy;
        if (o2 <= 0) continue;
        const ox = Math.sqrt(o2), i2 = rin * rin - dy * dy, ix = i2 > 0 ? Math.sqrt(i2) : -1;
        for (let side = 0; side < (ix < 0 ? 1 : 2); side++) {
          const xa = ix < 0 ? cx - ox : side === 0 ? cx - ox : cx + ix;
          const xb = ix < 0 ? cx + ox : side === 0 ? cx - ix : cx + ox;
          for (let x = Math.max(0, Math.floor(xa)); x <= Math.min(W - 1, Math.ceil(xb)); x++) {
            const dx = x + 0.5 - cx, u = Math.sqrt(dx * dx + dy * dy) - R;
            if (u < -6 || u > 3) continue;
            const i = y * W + x;
            if (hf[i] === 0) tch[nt++] = i;
            hf[i] += RIPPLE_LUT[Math.round((u + 6) * 10)] * amp + 1e-6;
          }
        }
      }
    }
    for (let k = 0; k < nt; k++) {
      const i = tch[k], h = hf[i];
      const x = i % W, y = (i - x) / W;
      const g = h - (x + 1 < W && y + 1 < H ? hf[i + W + 1] : 0);   // facing the light or not
      if (h > 0.04) L.put(x, y, 236, 250, 250, Math.min(220, 150 * h + Math.max(0, g) * 70));
      else if (h < -0.04) L.put(x, y, 18, 70, 78, Math.min(110, -h * 90));
    }
    for (let k = 0; k < nt; k++) hf[tch[k]] = 0;

    // bubbles reaching the surface: little bright beads that wobble, then pop
    for (const b of this.bubbles) {
      if (b.age < 0) continue;
      const x = sx(b.x + Math.sin(time * 9 + b.ph) * 0.4), y = sy(b.y);
      const a = 220 * Math.min(1, b.age * 6) * (1 - Math.max(0, (b.age - b.life * 0.8) / (b.life * 0.2)));
      L.put(x, y, 240, 255, 255, a);
      if (b.size > 1) { L.put(x + 1, y, 200, 236, 240, a * 0.7); L.put(x, y + 1, 200, 236, 240, a * 0.7); L.put(x + 1, y + 1, 120, 170, 180, a * 0.5); }
    }

    // floaters
    for (const f of this.floaters) {
      const x = sx(f.x), y = sy(f.y);
      const fa = Math.min(1, f.age / 1.5, (f.life - f.age) / 4) * 255;
      const c = f.col;
      const o = Math.round(((f.rot % TAU) + TAU) % TAU / (Math.PI / 2)) % 4;
      const dx = o % 2 === 0 ? 1 : 0, dy = 1 - dx;
      L.put(x, y + 1, 30, 50, 50, fa * 0.25);
      if (f.kind === 1) {
        // a leaf: pointed oval along its axis, a darker midrib, a little stem
        L.put(x + dy + 1, y + dx + 1, 30, 50, 50, fa * 0.22);
        L.put(x - dx, y - dy, c[0] * 1.06, c[1] * 1.04, c[2], fa);
        L.put(x, y, c[0] * 0.86, c[1] * 0.84, c[2] * 0.84, fa);
        L.put(x + dx, y + dy, c[0], c[1], c[2], fa);
        L.put(x + dy, y + dx, c[0] * 0.94, c[1] * 0.92, c[2] * 0.9, fa);
        L.put(x - dy, y - dx, c[0] * 1.05, c[1] * 1.03, c[2], fa);
        L.put(x + 2 * dx, y + 2 * dy, c[0] * 0.7, c[1] * 0.62, c[2] * 0.5, fa * 0.8);
      } else {
        L.put(x, y, c[0], c[1], c[2], fa);
        L.put(x + dx, y + dy, c[0] * 0.92, c[1] * 0.9, c[2] * 0.9, fa);
      }
    }

    L.flush(ctx);
  }

  /** Glowing things drawn after the day/night tint (fireflies). */
  drawGlow(ctx: CanvasRenderingContext2D, v: View, time: number) {
    if (!this.flies.length) return;
    const L = this.layer;
    L.clear();
    const sx = (x: number) => (x - v.camX) * v.ppu + v.w / 2;
    const sy = (y: number) => (y - v.camY) * v.ppu + v.h / 2;
    for (const f of this.flies) {
      const b = (Math.sin(time * 2.2 * f.sp + f.ph * 3) * 0.5 + 0.5) ** 2;
      const x = sx(f.x), y = sy(f.y);
      L.put(x, y, 230, 255, 140, 255 * b);
      L.put(x + 1, y, 210, 255, 120, 90 * b); L.put(x - 1, y, 210, 255, 120, 90 * b);
      L.put(x, y + 1, 210, 255, 120, 90 * b); L.put(x, y - 1, 210, 255, 120, 90 * b);
    }
    L.flush(ctx);
  }

  /** Effects that live above everything else (rain streaks, snow). */
  drawAir(ctx: CanvasRenderingContext2D) {
    const L = this.layer;
    L.clear();
    let any = false;
    for (const s of this.streaks) {
      any = true;
      for (let i = 0; i < 4; i++) L.put(s.x - i * 0.5 * this.wind.x, s.y - i * 1.6, 230, 240, 245, 70 - i * 12);
    }
    // falling rain: long thin slanted streaks, all parallel within a shower, that end on their ripple
    const v = this.view;
    if (v) {
      const sl = this.rainSlant, nl = Math.hypot(sl, 1);
      for (const d of this.drops) {
        any = true;
        const u = d.t / d.dur, rem = (1 - u) * d.fall;
        const hx = (d.wx - v.camX) * v.ppu + v.w / 2 - sl * rem, hy = (d.wy - v.camY) * v.ppu + v.h / 2 - rem;
        const len = 9;
        for (let i = 0; i < len; i++) L.put(hx - sl / nl * i, hy - i / nl, 214, 232, 246, (1 - i / len) * 165 * Math.min(1, u * 4));
      }
    }
    for (const f of this.flakes) {
      any = true;
      const fade = clamp((f.land - f.y) / 20, 0, 1) * clamp((f.y - f.y0) / 8, 0, 1);
      const shape = f.s === 2 ? FLAKE_BIG : FLAKE_SMALL, o = f.s === 2 ? 3 : 2;
      const fx = Math.round(v ? (f.x - v.camX) * v.ppu + v.w / 2 : f.x), fy = Math.round(v ? (f.y - v.camY) * v.ppu + v.h / 2 : f.y);
      // faint shadow first so flakes read over bright sand and snow-pale floors too
      for (const [dx, dy] of shape) L.put(fx + dx - o + 1, fy + dy - o + 1, 30, 50, 60, 55 * fade);
      for (const [dx, dy] of shape) L.put(fx + dx - o, fy + dy - o, 255, 255, 255, 235 * fade);
    }
    if (any) L.flush(ctx);
  }
}

// ---------------- lily pads ----------------

/** kind 0: lily pad, 1: lotus leaf (round, raised, glaucous, big flowers), 2: giant water lily */
interface Pad { id: number; x: number; y: number; r: number; notch: number; h: number; flower: number; tone: number; vis: number; mul: number; kind: number }

export class LilyPads {
  private cache = new Map<string, HTMLCanvasElement>();
  private shadows = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
  /** sprites kept: room for every pad on screen in the densest lotus field, and then some */
  private static KEEP = 700;
  private chunkPads = new Map<string, Pad[]>();
  private fade = new Map<number, number>();
  /** how present each pad is (1 = there): only between 0 and 1 while the season brings it in or out */
  private shown = new Map<number, number>();
  /** pads drawn last frame (sprite and position), so reflections can avoid them */
  lastDraws: { s: HTMLCanvasElement; x: number; y: number; r: number; id: number; kind: number; vis: number; a: number }[] = [];

  private padsFor(cx: number, cy: number): Pad[] {
    const key = cx + ',' + cy;
    let p = this.chunkPads.get(key);
    if (p) return p;
    p = [];
    const rnd = mulberry32((cx * 92837111) ^ (cy * 689287499) ^ 0x5bd1e995);
    const centre = biomeAt((cx + 0.5) * CHUNK, (cy + 0.5) * CHUNK, {} as BiomeW);
    const lotusChunk = centre.lotus > 0.45;
    const giantChunk = centre.victoria > 0.45;
    // lotus gardens: many big clusters of leaves
    const clusters = Math.floor(rnd() * 3.2 + (weighted(centre, PAD_MUL) > 1.1 ? 1.5 : 0) + (lotusChunk ? 4 : 0));
    // pads grow as clusters that touch each other but never overlap; every pad stays fully
    // inside its own chunk, so pads from neighbouring chunks can't overlap either
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const fits = (x: number, y: number, r: number) => {
      if (x - r < x0 + 1 || y - r < y0 + 1 || x + r > x0 + CHUNK - 1 || y + r > y0 + CHUNK - 1) return false;
      for (const q of p!) if (Math.hypot(q.x - x, q.y - y) < (q.r + r) * 0.97) return false;
      return true;
    };
    const add = (x: number, y: number, r: number) => {
      const bw = biomeAt(x, y, {} as BiomeW);
      p!.push({ id: Math.floor(rnd() * 1e9), x, y, r, notch: rnd() * TAU, h: rnd(), flower: rnd(), tone: rnd(), vis: 1, mul: weighted(bw, PAD_MUL), kind: bw.lotus > 0.5 ? 1 : 0 });
    };
    if (giantChunk) {
      // giant water lilies: a few huge pads, touching but never overlapping
      const n = 2 + Math.floor(rnd() * 3);
      for (let i = 0; i < n; i++) for (let tries = 0; tries < 12; tries++) {
        const r = 24 + rnd() * 26;
        const x = x0 + r + rnd() * (CHUNK - 2 * r), y = y0 + r + rnd() * (CHUNK - 2 * r);
        if (biomeAt(x, y, {} as BiomeW).victoria < 0.5 || !fits(x, y, r * 1.25)) continue;
        p.push({ id: Math.floor(rnd() * 1e9), x, y, r, notch: rnd() * TAU, h: rnd() * 0.5, flower: rnd(), tone: rnd(), vis: 1, mul: 1, kind: 2 });
        break;
      }
      this.chunkPads.set(key, p);
      return p;
    }
    for (let c = 0; c < clusters; c++) {
      const count = (lotusChunk ? 4 : 2) + Math.floor(rnd() * 6);
      // seed pad of the cluster
      let seeded = false;
      for (let tries = 0; tries < 6 && !seeded; tries++) {
        const r = 7 + rnd() * 12;
        const x = x0 + r + rnd() * (CHUNK - 2 * r), y = y0 + r + rnd() * (CHUNK - 2 * r);
        if (fits(x, y, r)) { add(x, y, r); seeded = true; }
      }
      if (!seeded) continue;
      const first = p.length - 1;
      // grow: each new pad nestles against a pad of this cluster
      for (let i = 1; i < count; i++) {
        for (let tries = 0; tries < 10; tries++) {
          const parent = p[first + Math.floor(rnd() * (p.length - first))];
          const r = 6 + rnd() * 11;
          const a = rnd() * TAU, d = (parent.r + r) * (1 + rnd() * 0.12);
          const x = parent.x + Math.cos(a) * d, y = parent.y + Math.sin(a) * d;
          if (fits(x, y, r)) { add(x, y, r); break; }
        }
      }
    }
    this.chunkPads.set(key, p);
    if (this.chunkPads.size > 200) { this.chunkPads.clear(); diag.load('cache', 'clear', { name: 'chunkPads' }); }
    return p;
  }

  /**
   * Lotus leaf: round with a softly waved edge, glaucous blue-green, a cupped centre catching the
   * light and fine veins radiating from the stalk; the flower stands above it, layered petals
   * fading from a white heart to pink tips around a golden seed pod.
   */
  private lotusSprite(p: Pad, R: number, pad: RGB, dark: RGB, key: string, bloom: boolean): HTMLCanvasElement {
    const size = Math.ceil(R * 2 + 6);
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const d8 = img.data, c = size / 2;
    const leaf = mix(pad, [108, 156, 132], 0.45), rim = mix(dark, [70, 104, 92], 0.4);
    const tone = 0.94 + p.tone * 0.12;
    const put = (x: number, y: number, col: RGB, l: number, a = 255) => {
      const k = (y * size + x) * 4; d8[k] = col[0] * l; d8[k + 1] = col[1] * l; d8[k + 2] = col[2] * l; d8[k + 3] = a;
    };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - c, dy = y + 0.5 - c, d = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
      const Re = R * (1 + 0.05 * Math.sin(ang * 9 + p.id));
      if (d <= Re) {
        let l = tone, col = leaf;
        if (d > Re - 1.2) { col = rim; l *= 0.9; }
        else {
          const u = d / Re;
          if (u > 0.5 && u < 0.78) l *= dx + dy < 0 ? 1.12 : 0.94;   // cupped: lit inner slope
          if (Math.abs(Math.sin((ang + p.notch) * 6.5)) < 0.1 && u > 0.16) l *= 1.1; // veins
          if (d < 1.3) { col = [196, 204, 140]; l = 1; }               // stalk
        }
        put(x, y, col, Math.round(l * 12) / 12);
      } else if (d <= Re + 1.3) put(x, y, [dark[0] * 0.45, dark[1] * 0.5, dark[2] * 0.5], 1, 200);
    }
    if (bloom && R >= 5) {
      const white = p.id % 4 === 0;
      const fx = c + Math.cos(p.notch + Math.PI) * R * 0.32, fy = c + Math.sin(p.notch + Math.PI) * R * 0.32;
      const fr = Math.max(3, R * 0.55), rot = p.id * 0.7;
      const tip: RGB = white ? [244, 196, 214] : [232, 92, 142], heart: RGB = white ? [255, 252, 250] : [255, 226, 236];
      const x0 = Math.max(0, Math.floor(fx - fr - 1)), x1 = Math.min(size - 1, Math.ceil(fx + fr + 1));
      const y0 = Math.max(0, Math.floor(fy - fr - 1)), y1 = Math.min(size - 1, Math.ceil(fy + fr + 1));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - fx, dy = y + 0.5 - fy, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
        const lit = 1.06 - (dx + dy) / fr * 0.1;
        const pod = fr * 0.22;
        if (d < pod) { put(x, y, hash2(x, y, p.id) > 0.75 ? [150, 140, 50] : [226, 210, 92], lit); continue; }
        const inner = Math.pow(Math.abs(Math.cos(3 * (a - rot - 0.5))), 0.6), rin = fr * 0.56 * (0.62 + 0.38 * inner);
        if (d < rin) { const t = d / rin; put(x, y, mix(heart, tip, t * t * 0.7), lit * (inner < 0.2 ? 0.86 : 1)); continue; }
        const outer = Math.pow(Math.abs(Math.cos(5 * (a - rot))), 0.6), rout = fr * (0.6 + 0.4 * outer);
        if (d < rout) { const t = d / rout; put(x, y, mix(heart, tip, Math.pow(t, 1.4)), lit * (outer < 0.18 ? 0.84 : 1)); continue; }
        if (d < rout + 1.1) put(x, y, [40, 60, 50], 1, 90);  // soft shadow under the petals
      }
    }
    ctx.putImageData(img, 0, 0);
    this.remember(key, cv);
    return cv;
  }

  /**
   * Giant water lily: a huge flat pad quilted by raised ribs (radial veins crossed by rings), its
   * rim turned up in a red band that shades the pad's edge; some have a big white flower blushing
   * pink at the heart, opening at the rim.
   */
  private giantSprite(p: Pad, R: number, pad: RGB, key: string, bloom: boolean): HTMLCanvasElement {
    const size = Math.ceil(R * 2.6 + 6);
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const d8 = img.data, c = size / 2;
    const leaf = mix(pad, [80, 132, 56], 0.5);
    const rimW = Math.max(2, R * 0.075), tone = 0.94 + p.tone * 0.1;
    const put = (x: number, y: number, col: RGB, l: number, a = 255) => {
      const k = (y * size + x) * 4; d8[k] = Math.min(255, col[0] * l); d8[k + 1] = Math.min(255, col[1] * l); d8[k + 2] = Math.min(255, col[2] * l); d8[k + 3] = a;
    };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - c, dy = y + 0.5 - c, d = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
      if (d <= R) {
        if (d > R - rimW) {                                  // the upturned rim
          const t = (d - (R - rimW)) / rimW;
          const lit = dx + dy < 0 ? 0.86 + 0.3 * t : 1.08 - 0.3 * t;  // inside face vs outside face
          put(x, y, mix([150, 58, 46], [204, 98, 72], t), d > R - 0.8 ? lit * 0.7 : lit);
          continue;
        }
        let l = tone;
        if (Math.abs(Math.sin(ang * 13 + p.id)) < 0.07 && d > 3) l *= 1.13;            // radial ribs
        const ring = d / 6 - Math.floor(d / 6);
        if (ring < 0.14 && d > 4) l *= 1.1;                                           // ring ribs
        else l *= 0.96 + 0.06 * Math.sin(ring * Math.PI);                             // quilted cells
        if (d > R - rimW - 2.2) l *= 0.8;                                             // shade of the rim
        if (dx + dy < -R * 0.7) l *= 1.06;
        let da = ang - p.notch; da = Math.atan2(Math.sin(da), Math.cos(da));
        if (Math.abs(da) * d < 0.6 && d > R * 0.15) l *= 0.6;                         // the seam
        if (d < 2) l *= 0.8;
        put(x, y, leaf, Math.round(l * 14) / 14);
      } else if (d <= R + 1.6) put(x, y, [20, 40, 34], 1, 170);
    }
    if (bloom) {
      const fx = c + Math.cos(p.notch + Math.PI) * R * 0.92, fy = c + Math.sin(p.notch + Math.PI) * R * 0.92;
      const fr = Math.max(4, R * 0.27), rot = p.id * 0.37;
      const x0 = Math.max(0, Math.floor(fx - fr - 2)), x1 = Math.min(size - 1, Math.ceil(fx + fr + 2));
      const y0 = Math.max(0, Math.floor(fy - fr - 2)), y1 = Math.min(size - 1, Math.ceil(fy + fr + 2));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - fx, dy = y + 0.5 - fy, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
        const lit = 1.05 - (dx + dy) / fr * 0.08;
        if (d < fr * 0.18) { put(x, y, hash2(x, y, p.id) > 0.6 ? [250, 214, 90] : [226, 120, 150], lit); continue; }
        const inner = Math.pow(Math.abs(Math.cos(4 * (a - rot - 0.4))), 0.5), rin = fr * 0.55 * (0.6 + 0.4 * inner);
        if (d < rin) { put(x, y, mix([236, 120, 160], [252, 226, 236], d / rin), lit * (inner < 0.2 ? 0.86 : 1)); continue; }
        const outer = Math.pow(Math.abs(Math.cos(6 * (a - rot))), 0.5), rout = fr * (0.55 + 0.45 * outer);
        if (d < rout) { put(x, y, mix([252, 242, 240], [255, 252, 250], d / rout), lit * (outer < 0.16 ? 0.84 : 1)); continue; }
        if (d < rout + 1.2) put(x, y, [30, 50, 40], 1, 90);
      }
    }
    ctx.putImageData(img, 0, 0);
    this.remember(key, cv);
    return cv;
  }

  /** a cached sprite, marked as just used */
  private recall(key: string) {
    const cv = this.cache.get(key);
    if (cv) { this.cache.delete(key); this.cache.set(key, cv); }
    return cv;
  }

  /** keeps a new sprite (the cache is trimmed once the frame's pads are drawn: see `trim`) */
  private remember(key: string, cv: HTMLCanvasElement) {
    this.cache.set(key, cv);
    diag.load('pad', this.seenIds.has(key.slice(0, key.indexOf('|'))) ? 'redraw' : 'view', { k: key, s: cv.width, n: this.cache.size });
    this.seenIds.add(key.slice(0, key.indexOf('|')));
    if (this.seenIds.size > 5000) this.seenIds.clear();
  }

  /**
   * Past the limit, the sprites unused for longest go, and their memory (and their shadow's) is
   * handed back at once. Emptying the whole cache instead redrew every pad on screen into new
   * canvases, thousands an hour, and after hours of play the pond slowed down. Only done after the
   * frame's pads are drawn, and never below the number this frame used (they are the most recent):
   * a dense lotus field seen from far out on a wide screen needs more than the limit, and sprites
   * freed in the middle of the frame were then drawn empty, which stopped the game.
   */
  private trim(used: number) {
    const keep = Math.max(LilyPads.KEEP, used + 100);
    while (this.cache.size > keep) {
      const [k, old] = this.cache.entries().next().value!;
      this.cache.delete(k);
      const sh = this.shadows.get(old);
      if (sh) { this.shadows.delete(old); releaseCanvas(sh); }
      releaseCanvas(old);
      diag.load('pad', 'evict', { k });
    }
  }
  /** pads already drawn once (a new sprite for one of them is a redraw: size or colour changed) */
  private seenIds = new Set<string>();

  private sprite(p: Pad, ppu: number, pad: RGB, dark: RGB, flowerCol: RGB | null): HTMLCanvasElement {
    // whole-pixel radius: a zoom change only re-rasterises a pad when its size really changes
    const R = Math.max(2, Math.round(p.r * ppu));
    if (p.kind === 1) {
      const key = `L${p.id}|${R}|${pad.map(c => c | 0).join()}|${flowerCol ? 1 : 0}`;
      return this.recall(key) ?? this.lotusSprite(p, R, pad, dark, key, !!flowerCol);
    }
    if (p.kind === 2) {
      const key = `V${p.id}|${R}|${pad.map(c => c | 0).join()}|${flowerCol ? 1 : 0}`;
      return this.recall(key) ?? this.giantSprite(p, R, pad, key, !!flowerCol);
    }
    const key = `${p.id}|${R}|${pad.map(c => c | 0).join()}|${flowerCol ? flowerCol.map(c => c | 0).join() : '-'}`;
    let cv = this.recall(key);
    if (cv) return cv;
    const size = Math.ceil(R * 2 + 4);
    cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const c = size / 2;
    const tone = 0.92 + p.tone * 0.14;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - c, dy = y + 0.5 - c;
      const d = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      let da = ang - p.notch; da = Math.atan2(Math.sin(da), Math.cos(da));
      const inNotch = Math.abs(da) < 0.24 && d > R * 0.08;
      const k = (y * size + x) * 4;
      if (d <= R && !inNotch) {
        let col = pad;
        let l = tone;
        if (d > R - 1.2) { col = dark; l *= 0.85; }          // rim
        else if (dx + dy < -R * 0.6) l *= 1.1;               // highlight
        // radial veins
        const vein = Math.abs(Math.sin((ang - p.notch) * 7)) < 0.12 && d > R * 0.18 && d < R - 2;
        if (vein) l *= 0.9;
        if (d < R * 0.12) l *= 0.88;
        l = Math.round(l * 10) / 10;
        img.data[k] = col[0] * l; img.data[k + 1] = col[1] * l; img.data[k + 2] = col[2] * l; img.data[k + 3] = 255;
      } else if (d <= R + 1.3 && !inNotch) {
        img.data[k] = dark[0] * 0.45; img.data[k + 1] = dark[1] * 0.5; img.data[k + 2] = dark[2] * 0.5; img.data[k + 3] = 200;
      }
    }
    ctx.putImageData(img, 0, 0);
    // lotus flower
    if (flowerCol && R >= 5) {
      const fx = c + Math.cos(p.notch + Math.PI) * R * 0.3, fy = c + Math.sin(p.notch + Math.PI) * R * 0.3;
      const fr = Math.max(2, R * 0.38);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + p.id;
        const px = fx + Math.cos(a) * fr * 0.6, py = fy + Math.sin(a) * fr * 0.6;
        ctx.fillStyle = `rgb(${flowerCol[0] * 0.86 | 0},${flowerCol[1] * 0.82 | 0},${flowerCol[2] * 0.86 | 0})`;
        ctx.fillRect(Math.round(px - 1), Math.round(py - 1), 2, 2);
      }
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + p.id * 1.3;
        ctx.fillStyle = `rgb(${flowerCol[0] | 0},${flowerCol[1] | 0},${flowerCol[2] | 0})`;
        ctx.fillRect(Math.round(fx + Math.cos(a) * fr * 0.32 - 0.5), Math.round(fy + Math.sin(a) * fr * 0.32 - 0.5), 1 + (fr > 4 ? 1 : 0), 1 + (fr > 4 ? 1 : 0));
      }
      ctx.fillStyle = '#f6d65a';
      ctx.fillRect(Math.round(fx - 0.5), Math.round(fy - 0.5), 1, 1);
    }
    this.remember(key, cv);
    return cv;
  }

  private shadowOf(s: HTMLCanvasElement): HTMLCanvasElement {
    let sh = this.shadows.get(s);
    if (sh) return sh;
    sh = document.createElement('canvas');
    diag.load('padShadow', 'new', { s: s.width });
    sh.width = s.width; sh.height = s.height;
    const c = sh.getContext('2d')!;
    c.drawImage(s, 0, 0);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = 'rgba(8,34,40,0.32)';
    c.fillRect(0, 0, sh.width, sh.height);
    this.shadows.set(s, sh);
    return sh;
  }

  /** Draw pads; pads over `hide` (player screen position) fade to translucent. */
  draw(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number, dt: number, hide: { x: number; y: number; r: number }[]) {
    const pal = env.palette;
    const halfW = v.w / 2 / v.ppu, halfH = v.h / 2 / v.ppu;
    const c0 = Math.floor((v.camX - halfW - 30) / CHUNK), c1 = Math.floor((v.camX + halfW + 30) / CHUNK);
    const r0 = Math.floor((v.camY - halfH - 30) / CHUNK), r1 = Math.floor((v.camY + halfH + 30) / CHUNK);
    const qPad = pal.pad.map(c => Math.round(c / 6) * 6) as RGB;
    const qDark = pal.padDark.map(c => Math.round(c / 6) * 6) as RGB;
    const qFlower = pal.flower.map(c => Math.round(c / 8) * 8) as RGB;
    const draws: { s: HTMLCanvasElement; x: number; y: number; so: number; a: number; vis: number; r: number; id: number; kind: number }[] = [];
    for (let cy = r0; cy <= r1; cy++) for (let cx = c0; cx <= c1; cx++) {
      for (const p of this.padsFor(cx, cy)) {
        // a pad is there or not (fully opaque); when the season brings pads in or out, each one
        // fades over about a second instead of popping (a pad first seen is shown as it is)
        const want = pal.padDensity * Math.min(1, p.mul) > p.h ? 1 : 0;
        const v0 = this.shown.get(p.id);
        let vis = v0 === undefined ? want : v0 + (want - v0) * (1 - Math.exp(-3 * dt));
        if (Math.abs(want - vis) < 0.01) vis = want;
        if (vis <= 0) { this.shown.delete(p.id); continue; }
        this.shown.set(p.id, vis);
        const bob = Math.sin(time * 0.35 + p.id) * (p.kind === 2 ? 0.4 : 1.2);
        const x = (p.x + bob - v.camX) * v.ppu + v.w / 2, y = (p.y + Math.cos(time * 0.3 + p.id) - v.camY) * v.ppu + v.h / 2;
        const R = p.r * v.ppu;
        if (x < -R - 4 || y < -R - 4 || x > v.w + R + 4 || y > v.h + R + 4) continue;
        let target = 1;
        for (const hd of hide) if (Math.hypot(hd.x - x, hd.y - y) < R + hd.r) { target = 0.35; break; }
        const f0 = this.fade.get(p.id) ?? 1;
        const f = f0 + (target - f0) * (1 - Math.exp(-6 * dt));
        this.fade.set(p.id, f);
        // most lotus flowers are a vivid pink, the others take the season's colour
        const chance = p.kind === 1 ? Math.min(0.6, pal.flowerChance * 2.2 + 0.12) : p.kind === 2 ? Math.min(0.45, pal.flowerChance * 1.6 + 0.1) : pal.flowerChance;
        const flower = p.flower < chance ? (p.id % 3 !== 0 ? PINK_LOTUS : qFlower) : null;
        const s = this.sprite(p, v.ppu, qPad, qDark, flower);
        draws.push({ s, x: Math.round(x - s.width / 2), y: Math.round(y - s.height / 2), so: Math.max(1, Math.round(R * (p.kind === 1 ? 0.4 : p.kind === 2 ? 0.09 : 0.22))), a: f * vis, vis, r: R, id: p.id, kind: p.kind });
      }
    }
    for (const d of draws) { ctx.globalAlpha = d.vis; ctx.drawImage(this.shadowOf(d.s), d.x + d.so, d.y + Math.round(d.so * 1.3)); }
    for (const d of draws) { ctx.globalAlpha = d.a; ctx.drawImage(d.s, d.x, d.y); }
    this.trim(draws.length);
    this.lastDraws = draws;
    ctx.globalAlpha = 1;
    if (this.fade.size > 2000) { this.fade.clear(); diag.load('cache', 'clear', { name: 'padFade' }); }
    if (this.shown.size > 2000) { this.shown.clear(); diag.load('cache', 'clear', { name: 'padShown' }); }
  }
}
