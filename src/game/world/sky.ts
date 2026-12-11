import { clamp, hash2, vnoise } from '../../core/math';
import type { View } from '../koi/render';
import { seasonal } from './decor';
import { DAY_LEN, type Environment } from './environment';

/** where something drawn on the water surface sits (the lily pads), to keep reflections off it */
export interface Occluder { s: CanvasImageSource; x: number; y: number }

/** lunar cycle, in game days */
const LUNAR_DAYS = 8;

type C3 = [number, number, number];
/**
 * A firework spark, in world units (it stays where it burst while the koi swims on): `c` its
 * colour, turning to `c2` as it fades; `tw` how much it twinkles; `tail` how long a streak it
 * leaves; `sz` 2 for the fat sparks of a big shell.
 */
interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number; c: C3; c2: C3 | null; drag: number; grav: number; tw: number; tail: number; sz: number }
/** a rocket (world units); `wait`: seconds before it leaves (a salvo goes up one after the other) */
interface Rocket { x: number; y: number; vy: number; ty: number; wait: number; kind: number; cols: C3[]; big: number; s: number; k: number; glitter: boolean }
/* `s`: how much bigger than at the reference view the bursts are drawn (they keep their size on
   screen); `k`: the same in world units per pixel; `big`: 1 or so, about 2 for a big shell */
const FW_COLS: C3[] = [[255, 70, 90], [255, 140, 50], [255, 222, 90], [140, 255, 110], [80, 220, 255], [90, 130, 255], [175, 110, 255], [255, 110, 210], [255, 255, 255]];
const GOLD: C3 = [255, 190, 80], SILVER: C3 = [214, 228, 255];
/** kinds of shell: 0 peony, 1 willow, 2 ring, 3 two-tone, 4 chrysanthemum (layers), 5 silver strobe, 6 golden crown, 7 confetti */
const KIND_W = [3, 1.4, 1.4, 1.4, 1.2, 1, 0.8, 1.1];
const BIG_KIND_W = [1, 1.2, 0.4, 0.4, 2.6, 0.6, 1.6, 1.6];
/** how wide each kind opens, next to a peony (its sparks' reach; willows and crowns trail far below theirs) */
const KIND_REACH = [1, 0.68, 1.15, 0.88, 1.08, 0.79, 0.67, 0.94];
const pickW = (w: number[]) => { let v = Math.random() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < w.length; i++) if ((v -= w[i]) <= 0) return i; return 0; };

/**
 * An additive pixel buffer: sparks add their light, so where they cross they brighten toward white.
 * Only the box drawn into is cleared and uploaded.
 */
class GlowBuf {
  canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private img!: ImageData;
  private d!: Uint8ClampedArray;
  private w = 0; private h = 0;
  private x0 = 1 << 30; private y0 = 1 << 30; private x1 = -1; private y1 = -1;
  resize(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    this.w = this.canvas.width = w; this.h = this.canvas.height = h;
    this.img = this.ctx.createImageData(w, h);
    this.d = this.img.data;
    this.x0 = this.y0 = 1 << 30; this.x1 = this.y1 = -1;
  }
  clear() {
    if (this.x1 < this.x0) return;
    for (let y = this.y0; y <= this.y1; y++) this.d.fill(0, (y * this.w + this.x0) * 4, (y * this.w + this.x1 + 1) * 4);
    this.x0 = this.y0 = 1 << 30; this.x1 = this.y1 = -1;
  }
  add(x: number, y: number, r: number, g: number, b: number, k: number) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || k <= 0.01) return;
    if (x < this.x0) this.x0 = x; if (x > this.x1) this.x1 = x;
    if (y < this.y0) this.y0 = y; if (y > this.y1) this.y1 = y;
    const i = (y * this.w + x) * 4, d = this.d;
    d[i] += r * k; d[i + 1] += g * k; d[i + 2] += b * k; d[i + 3] = 255;
  }
  /** draws what was added (on a 'lighter' context: black adds nothing) */
  flush(c: CanvasRenderingContext2D) {
    if (this.x1 < this.x0) return;
    const x = this.x0, y = this.y0, w = this.x1 - x + 1, h = this.y1 - y + 1;
    this.ctx.putImageData(this.img, 0, 0, x, y, w, h);
    c.drawImage(this.canvas, x, y, w, h, x, y, w, h);
  }
}

/**
 * The sky, as the pond sees it: reflections on the water (moon with its phases, stars, aurora,
 * rainbow) and the light the sky throws on it (golden hours).
 * Reflections follow the viewer, not the world, so they stay put on screen while the koi swims;
 * fireworks are the exception: each stays where it burst.
 */
export class Sky {
  private layer = document.createElement('canvas');
  private lctx = this.layer.getContext('2d')!;
  private halo: HTMLCanvasElement | null = null;
  private curtain: HTMLCanvasElement | null = null;
  // rainbow: how wet the last while was, and the bow's own life
  private wet = 0;
  private bowLeft = 0;
  private bow = 0;
  private auroraCv = document.createElement('canvas');
  private auroraCtx = this.auroraCv.getContext('2d')!;
  private auroraN = 0;
  // fireworks (summer festival nights)
  private sparks: Spark[] = [];
  private rockets: Rocket[] = [];
  private flashes: { x: number; y: number; age: number; s: number }[] = [];
  private glowBuf = new GlowBuf();
  private fwT = 3;
  /** seconds left of a show started by hand (the test button), whatever the season or the hour */
  private showT = 0;
  /** most sparks alive at once (the game lowers it with the quality) */
  budget = 2800;
  /**
   * A firework bursts, now: `size` how wide it opens (1 for an ordinary shell, up to about 2.6),
   * `crackle` if it crackles, `pan` where across the screen (-1 left, 1 right).
   */
  onBurst?: (size: number, crackle: boolean, pan: number) => void;
  /** a show is about to begin (its sounds can be fetched) */
  onShow?: () => void;
  private showing = false;

  /** starts a fireworks show now, for `seconds` (to try them: `game.sky.show()` in a dev build's console) */
  show(seconds = 45) { this.showT = seconds; this.fwT = 0; }

  /**
   * Reflections and light, drawn after the night tint (they shine). `occ`: the lily pads drawn
   * this frame, so reflections don't land on them.
   */
  draw(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number, dt: number, occ: Occluder[]) {
    const w = env.weather, night = 1 - env.daylight;
    const clear = (1 - w.cloud * 0.92) * (1 - w.fog * 0.7) * (1 - w.rain * 0.9);
    // rainbow after the rain
    this.wet = Math.max(this.wet - dt / 150, w.rain);
    if (this.bowLeft <= 0 && this.wet > 0.3 && w.rain < 0.05 && env.daylight > 0.45) { this.bowLeft = 85; this.wet = 0; }
    if (this.bowLeft > 0) { this.bowLeft -= dt; this.bow = clamp(Math.min((85 - this.bowLeft) / 6, this.bowLeft / 18), 0, 1) * env.daylight * (1 - w.rain); }
    else this.bow = 0;
    const auroraK = seasonal(env, [0, 0, 0.1, 1]) * Math.max(0, night - 0.3) / 0.7 * clear;
    const day = Math.floor(env.s.clock / DAY_LEN);
    this.showT = Math.max(0, this.showT - dt);
    const festival = this.showT > 0 || (seasonal(env, [0, 1, 0, 0]) > 0.5 && hash2(day, 0, 600) < 0.5 && env.dayT > 0.82 && env.dayT < 0.98 && w.rain < 0.1) ? 1 : 0;
    if (festival && !this.showing) this.onShow?.();
    this.showing = festival > 0;
    const fw = festival > 0 || this.sparks.length > 0 || this.rockets.length > 0;
    if (this.bow > 0.01 || auroraK > 0.03 || fw) {
      const L = this.layer, c = this.lctx;
      if (L.width !== v.w || L.height !== v.h) { L.width = v.w; L.height = v.h; }
      c.clearRect(0, 0, v.w, v.h);
      c.globalCompositeOperation = 'lighter';
      if (auroraK > 0.03) {
        // the curtains fold slowly: drawn every other frame into their own layer, kept in between
        const A = this.auroraCv, ac = this.auroraCtx;
        if (A.width !== v.w || A.height !== v.h) { A.width = v.w; A.height = v.h; this.auroraN = 0; }
        if ((this.auroraN++ & 1) === 0) {
          ac.clearRect(0, 0, v.w, v.h);
          ac.globalCompositeOperation = 'lighter';
          this.aurora(ac, v, time, auroraK);
          ac.globalCompositeOperation = 'source-over';
        }
        c.drawImage(A, 0, 0);
      } else this.auroraN = 0;
      if (this.bow > 0.01) this.rainbow(c, v, time, this.bow);
      if (fw) this.fireworks(c, v, dt, festival);
      // the reflections stop at the lily pads
      c.globalCompositeOperation = 'destination-out';
      for (const o of occ) c.drawImage(o.s, o.x, o.y);
      c.globalCompositeOperation = 'source-over';
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(L, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    }
    this.golden(ctx, v, env);
  }

  // ------------------------------------------------------------------ moon and stars
  /** how full the moon is tonight (0 new, 1 full) */
  moonFullness(env: Environment) { return 1 - Math.abs(this.moonPhase(env) - 0.5) * 2; }

  private moonPhase(env: Environment) {
    return ((env.s.clock / DAY_LEN / LUNAR_DAYS) % 1 + 1) % 1;
  }

  private glow(): HTMLCanvasElement {
    if (this.halo) return this.halo;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const c = cv.getContext('2d')!;
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(220,230,255,0.9)');
    g.addColorStop(0.3, 'rgba(180,200,240,0.3)');
    g.addColorStop(1, 'rgba(180,200,240,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
    return (this.halo = cv);
  }

  // ------------------------------------------------------------------ aurora
  /** a vertical streak of aurora: transparent top, violet, then a bright green lower edge */
  private curtainTex(): HTMLCanvasElement {
    if (this.curtain) return this.curtain;
    const cv = document.createElement('canvas');
    cv.width = 1; cv.height = 64;
    const c = cv.getContext('2d')!;
    const g = c.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, 'rgba(170,90,220,0)');
    g.addColorStop(0.35, 'rgba(170,100,230,0.45)');
    g.addColorStop(0.75, 'rgba(90,230,170,0.85)');
    g.addColorStop(0.92, 'rgba(150,255,200,1)');
    g.addColorStop(1, 'rgba(120,255,190,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 1, 64);
    return (this.curtain = cv);
  }

  /** winter nights: slow curtains of light folding across the water */
  private aurora(c: CanvasRenderingContext2D, v: View, time: number, k: number) {
    const tex = this.curtainTex();
    for (let layer = 0; layer < 2; layer++) {
      for (let x = 0; x < v.w; x++) {
        const n = vnoise(x * 0.012 + time * 0.05 + layer * 10, time * 0.03, 560 + layer);
        const yc = v.h * (0.3 + 0.14 * layer) + Math.sin(x * 0.018 + time * 0.12 + layer * 2) * v.h * 0.06 + (n - 0.5) * v.h * 0.12;
        const len = v.h * (0.16 + 0.22 * n);
        const ray = vnoise(x * 0.06 + time * 0.35, layer * 7 + time * 0.08, 570 + layer);
        c.globalAlpha = k * (0.05 + 0.3 * ray * ray) * (layer ? 0.7 : 1);
        c.drawImage(tex, x, Math.round(yc - len), 1, Math.round(len));
      }
    }
    c.globalAlpha = 1;
  }

  // ------------------------------------------------------------------ fireworks
  /**
   * Summer festival nights: salvos of two or three rockets climb and burst high above, mirrored on
   * the pond, one salvo hard on the heels of the last, now and then a barrage of five to seven.
   * Peonies (some turning colour as they fade), golden or silver willows drooping slowly, rings and
   * double rings, two-tone bursts, chrysanthemums of three or four coloured layers, twinkling silver
   * strobes, golden crowns, confetti; about one shell in four is a big one. Everything stays where
   * it burst (world coordinates) while the koi swims on; each burst lights the water for an
   * instant, and its soft boom arrives a moment later.
   */
  private fireworks(c: CanvasRenderingContext2D, v: View, dt: number, on: number) {
    // world → screen: x * ppu + ox
    const ppu = v.ppu, ox = v.w / 2 - v.camX * ppu, oy = v.h / 2 - v.camY * ppu;
    this.fwT -= dt;
    if (on && this.fwT <= 0) {
      const barrage = Math.random() < 0.12;
      const n = barrage ? 5 + Math.floor(Math.random() * 3) : Math.random() < 0.55 ? 3 : 2;
      this.fwT = barrage ? 2.4 + Math.random() * 1.2 : 0.6 + Math.random() * 1.1;
      // spread across the view: each rocket its own band of the width, in a random order
      const order = Array.from({ length: n }, (_, i) => i).sort(() => Math.random() - 0.5);
      for (let i = 0; i < n; i++) this.launch(v, (order[i] + 0.15 + 0.7 * Math.random()) / n, i * (barrage ? 0.12 : 0.08 + Math.random() * 0.3));
    }
    const G = this.glowBuf;
    G.resize(v.w, v.h);
    G.clear();
    // rockets: a small rising spark with a faint tail, some shedding glitter
    for (const r of this.rockets) {
      if (r.wait > 0) { r.wait -= dt; continue; }
      r.y += r.vy * dt; r.vy *= 1 - dt * 0.6;
      const sx = r.x * ppu + ox, sy = r.y * ppu + oy;
      G.add(sx, sy, 255, 226, 180, 0.9); G.add(sx, sy + 1, 255, 226, 180, 0.6);
      for (let i = 2; i < 6; i++) G.add(sx, sy + i, 255, 190, 120, 0.3 * (1 - i / 6));
      if (r.glitter && Math.random() < dt * 40) this.sparks.push({ x: r.x + (Math.random() - 0.5) * 2 / ppu, y: r.y + 3 / ppu, vx: (Math.random() - 0.5) * 6 / ppu, vy: 4 / ppu, age: 0, life: 0.35 + Math.random() * 0.3, c: GOLD, c2: null, drag: 2, grav: 10 / ppu, tw: 0.8, tail: 0, sz: 1 });
      if (r.y <= r.ty || r.vy > -12 / ppu) this.burst(r, (sx - v.w / 2) / (v.w / 2));
    }
    this.rockets = this.rockets.filter(r => r.wait > 0 || (r.y > r.ty && r.vy <= -12 / ppu));
    // flashes on the water
    for (const f of this.flashes) {
      f.age += dt;
      c.globalAlpha = 0.32 * Math.max(0, 1 - f.age / 0.35);
      const s = 90 * f.s;
      c.drawImage(this.glow(), f.x * ppu + ox - s / 2, f.y * ppu + oy - s / 2, s, s);
    }
    this.flashes = this.flashes.filter(f => f.age < 0.35);
    c.globalAlpha = 1;
    // sparks with short streaks behind them
    const sp = this.sparks;
    let n = 0;
    for (let j = 0; j < sp.length; j++) {
      const p = sp[j];
      p.age += dt;
      if (p.age >= p.life) continue;
      sp[n++] = p;
      const k = 1 - p.drag * dt;
      p.vx *= k; p.vy = p.vy * k + p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      const sx = p.x * ppu + ox, sy = p.y * ppu + oy;
      if (sx < -10 || sy < -10 || sx > v.w + 10 || sy > v.h + 10) continue;
      const u = p.age / p.life;
      let a = u < 0.65 ? 1 : (1 - u) / 0.35;
      if (u > 0.6 && Math.random() < 0.3) a *= 0.3;              // crackling at the end
      if (p.tw && u > 0.2 && Math.random() < p.tw * 0.5) a *= 0.15; // twinkling
      let R = p.c[0], Gc = p.c[1], B = p.c[2];
      if (p.c2 && u > 0.4) {                                       // turning colour as it fades
        const m = Math.min(1, (u - 0.4) / 0.2);
        R += (p.c2[0] - R) * m; Gc += (p.c2[1] - Gc) * m; B += (p.c2[2] - B) * m;
      }
      if (u < 0.08) { R += (255 - R) * 0.5; Gc += (255 - Gc) * 0.5; B += (255 - B) * 0.5; } // white-hot at first
      for (let i = 1; i <= p.tail; i++) G.add(sx - p.vx * ppu * i * 0.022, sy - p.vy * ppu * i * 0.022, R, Gc, B, a * 0.4 * (1 - i / (p.tail + 1)));
      if (u < (p.sz > 1 ? 0.55 : 0.3)) {
        const h = a * (p.sz > 1 ? 0.85 : 0.6);
        G.add(sx, sy, R, Gc, B, h); G.add(sx + 1, sy, R, Gc, B, h); G.add(sx, sy + 1, R, Gc, B, h); G.add(sx + 1, sy + 1, R, Gc, B, h);
      } else G.add(sx, sy, R, Gc, B, a);
    }
    sp.length = n;
    G.flush(c);
  }

  /** a rocket from the bottom of the view; `fx` where across it (0..1), `wait` before it leaves */
  private launch(v: View, fx: number, wait: number) {
    const ppu = v.ppu, W = v.w / ppu, H = v.h / ppu;
    const big = Math.random() < 0.25 ? 1.7 + Math.random() * 0.6 : 0.8 + Math.random() * 0.35;
    const kind = pickW(big > 1.5 ? BIG_KIND_W : KIND_W);
    // four colours, all different (a shell uses one to four of them)
    const pool = FW_COLS.slice(), cols: C3[] = [];
    for (let i = 0; i < 4; i++) cols.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    // some many-coloured shells get a gold or silver layer, some peonies are all gold or silver
    if ((kind === 4 || kind === 7) && Math.random() < 0.4) cols[Math.floor(Math.random() * 4)] = Math.random() < 0.5 ? GOLD : SILVER;
    if (kind === 0 && Math.random() < 0.25) cols[0] = Math.random() < 0.5 ? GOLD : SILVER;
    // the bursts keep their size on screen at any zoom; big shells burst higher, to fit
    const s = clamp(v.h / 300, 0.8, 2.4);
    const at = big > 1.5 ? 0.1 + Math.random() * 0.2 : 0.12 + Math.random() * 0.38;
    this.rockets.push({
      x: v.camX + (0.08 + 0.84 * fx - 0.5) * W, y: v.camY + H / 2 + 4 / ppu, vy: -H * (0.95 + Math.random() * 0.25),
      ty: v.camY + (at - 0.5) * H, wait, kind, cols, big, s, k: s / ppu, glitter: Math.random() < 0.4,
    });
  }

  /** `px`: where across the view it bursts (-1 left edge, 1 right edge) */
  private burst(r: Rocket, px: number) {
    const k = r.k, K = k * r.big, sz = r.big > 1.5 ? 2 : 1;
    const m = (r.big > 1.5 ? r.big * 1.15 : 1) * clamp(Math.sqrt(r.s), 0.9, 1.4);
    const sph = () => 0.35 + 0.65 * Math.sqrt(Math.random());
    const ang = (i: number, n: number) => (i / n) * Math.PI * 2 + Math.random() * 0.08;
    const add = (a: number, speed: number, life: number, drag: number, c: C3, c2: C3 | null = null, tw = 0, tail = 3, grav = 16) => {
      this.sparks.push({ x: r.x, y: r.y, vx: Math.cos(a) * speed * K, vy: Math.sin(a) * speed * K * 0.85, age: 0, life: life * (0.8 + Math.random() * 0.4), c, c2, drag, grav: grav * k, tw, tail, sz });
    };
    const [c0, c1] = r.cols;
    switch (r.kind) {
      case 0: { // peony, some turning colour as they fade
        const n = Math.round(80 * m), turn = Math.random() < 0.4 ? c1 : null;
        for (let i = 0; i < n; i++) add(ang(i, n), 78 * sph(), 1.8, 1.2, c0, turn);
        break;
      }
      case 1: { // willow: gold or silver, long drooping streaks
        const col = Math.random() < 0.3 ? SILVER : GOLD, n = Math.round(70 * m);
        for (let i = 0; i < n; i++) add(ang(i, n), 64 * sph(), 3.2, 1.9, col, null, 0.25, 5, 20);
        break;
      }
      case 2: { // ring, half the time a second, smaller ring of another colour inside
        const n = Math.round(56 * m);
        for (let i = 0; i < n; i++) add(ang(i, n), 82, 1.6, 1.1, c0);
        if (Math.random() < 0.5) { const n2 = Math.round(40 * m); for (let i = 0; i < n2; i++) add(ang(i, n2), 46, 1.5, 1.1, c1); }
        break;
      }
      case 3: { // two-tone: one half of each colour
        const n = Math.round(90 * m), off = Math.random() * Math.PI * 2;
        for (let i = 0; i < n; i++) { const a = ang(i, n); add(a, 74 * sph(), 2, 1.3, Math.sin(a - off) > 0 ? c0 : c1); }
        break;
      }
      case 4: { // chrysanthemum: three or four layers, each its own colour, the outer the widest
        const L = r.big > 1.5 || Math.random() < 0.5 ? 4 : 3, n = Math.round(130 * m);
        for (let l = 0; l < L; l++) {
          const f = (l + 1) / L, nl = Math.round(n * (0.4 + 0.6 * f) / (L * 0.7));
          for (let i = 0; i < nl; i++) add(ang(i, nl), 84 * f * (0.88 + 0.12 * Math.random()), 1.7 + 0.3 * f, 1.2, r.cols[l]);
        }
        break;
      }
      case 5: { // silver strobe: twinkling silver, a few golden sparks among them
        const n = Math.round(90 * m);
        for (let i = 0; i < n; i++) add(ang(i, n), 72 * sph(), 2.3, 1.4, i % 5 ? SILVER : GOLD, null, 0.9, 1);
        break;
      }
      case 6: { // golden crown: slow, long-lived gold glittering as it falls, some turning silver
        const n = Math.round(85 * m);
        for (let i = 0; i < n; i++) add(ang(i, n), 70 * sph(), 3.4, 1.6, GOLD, Math.random() < 0.3 ? SILVER : null, 0.45, 5, 18);
        break;
      }
      default: { // confetti: every spark one of three or four colours
        const n = Math.round(100 * m), nc = Math.random() < 0.5 ? 3 : 4;
        for (let i = 0; i < n; i++) add(ang(i, n), 76 * sph(), 1.9, 1.25, r.cols[Math.floor(Math.random() * nc)]);
      }
    }
    if (this.sparks.length > this.budget) this.sparks.splice(0, this.sparks.length - this.budget);
    this.flashes.push({ x: r.x, y: r.y, age: 0, s: r.s * r.big });
    // heard as it bursts, as loud as it is wide; willows, strobes and crowns crackle, and a few of the others
    this.onBurst?.(KIND_REACH[r.kind] * r.big, r.kind === 1 || r.kind === 5 || r.kind === 6 || Math.random() < 0.2, Math.max(-1, Math.min(1, px)) * 0.75);
  }

  // ------------------------------------------------------------------ rainbow
  private rainbow(c: CanvasRenderingContext2D, v: View, time: number, k: number) {
    const cols = ['255,70,70', '255,150,60', '255,230,80', '90,220,110', '80,170,255', '110,100,240', '180,90,230'];
    // the right foot always lands on the bottom edge (near the right corner) whatever the screen's
    // shape; the bow then rises and leaves through the left edge or the bottom
    const cy = v.h * 1.06, R = Math.min(v.h * 0.92, v.h * 0.6 + v.w * 0.3);
    const cx = v.w * 0.92 - Math.sqrt(R * R - (cy - v.h) ** 2);
    const below = v.h + 12; // each band runs until it is past the bottom edge
    c.lineWidth = 2.2;
    for (let i = 0; i < cols.length; i++) {
      const r = R - i * 2.2, s = Math.asin(Math.min(1, (cy - below) / r));
      const shimmer = 0.85 + 0.15 * Math.sin(time * 0.8 + i);
      c.strokeStyle = `rgba(${cols[i]},${(0.2 * k * shimmer).toFixed(3)})`;
      c.beginPath();
      c.arc(cx, cy, r, Math.PI + s, Math.PI * 2 - s);
      c.stroke();
    }
  }

  // ------------------------------------------------------------------ golden hours
  /** warm light raking the water at sunrise and sunset */
  private golden(ctx: CanvasRenderingContext2D, v: View, env: Environment) {
    const t = env.dayT, w = env.weather;
    const dawn = Math.max(0, 1 - Math.abs(t - 0.27) / 0.07), dusk = Math.max(0, 1 - Math.abs(t - 0.73) / 0.07);
    const g = Math.max(dawn, dusk) * (1 - w.cloud * 0.7) * (1 - w.rain);
    if (g <= 0.01) return;
    ctx.globalCompositeOperation = 'screen';
    const fromRight = dawn > dusk;
    const grad = ctx.createLinearGradient(fromRight ? v.w : 0, 0, fromRight ? 0 : v.w, v.h);
    grad.addColorStop(0, `rgba(255,170,90,${(0.22 * g).toFixed(3)})`);
    grad.addColorStop(0.5, `rgba(255,120,120,${(0.08 * g).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(120,90,170,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, v.w, v.h);
    ctx.globalCompositeOperation = 'source-over';
  }
}
