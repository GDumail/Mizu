import { clamp, hash2, vnoise } from '../../core/math';
import type { View } from '../koi/render';
import { seasonal } from './decor';
import { DAY_LEN, type Environment } from './environment';

/** where something drawn on the water surface sits (the lily pads), to keep reflections off it */
export interface Occluder { s: CanvasImageSource; x: number; y: number }

/** lunar cycle, in game days */
const LUNAR_DAYS = 8;

interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number; col: [number, number, number]; drag: number; tx: number[]; ty: number[] }
interface Rocket { x: number; y: number; vy: number; ty: number; kind: number; col: [number, number, number]; col2: [number, number, number] }
const FW_COLS: [number, number, number][] = [[255, 90, 110], [255, 190, 70], [120, 220, 255], [170, 120, 255], [120, 255, 160], [255, 255, 255], [255, 140, 220]];

/**
 * The sky, as the pond sees it: reflections on the water (moon with its phases, stars, aurora,
 * rainbow) and the light the sky throws on it (golden hours, dawn rays, cloud shadows).
 * Reflections follow the viewer, not the world, so they stay put on screen while the koi swims.
 */
export class Sky {
  private layer = document.createElement('canvas');
  private lctx = this.layer.getContext('2d')!;
  private moons = new Map<number, HTMLCanvasElement>();
  private halo: HTMLCanvasElement | null = null;
  private curtain: HTMLCanvasElement | null = null;
  private shadowTex: HTMLCanvasElement | null = null;
  // rainbow: how wet the last while was, and the bow's own life
  private wet = 0;
  private bowLeft = 0;
  private bow = 0;
  // fireworks (summer festival nights)
  private sparks: Spark[] = [];
  private rockets: Rocket[] = [];
  private flashes: { x: number; y: number; age: number; col: [number, number, number] }[] = [];
  private fwT = 3;
  /** a firework burst: `delay` until its sound arrives (it travels), `size` how big it was */
  onBurst?: (delay: number, size: number) => void;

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
    const starK = night * clear;
    const auroraK = seasonal(env, [0, 0, 0.1, 1]) * Math.max(0, night - 0.3) / 0.7 * clear;
    const day = Math.floor(env.s.clock / DAY_LEN);
    const festival = seasonal(env, [0, 1, 0, 0]) > 0.5 && hash2(day, 0, 600) < 0.5 && env.dayT > 0.82 && env.dayT < 0.98 && w.rain < 0.1 ? 1 : 0;
    const fw = festival > 0 || this.sparks.length > 0 || this.rockets.length > 0;
    if (starK > 0.03 || this.bow > 0.01 || auroraK > 0.03 || fw) {
      const L = this.layer, c = this.lctx;
      if (L.width !== v.w || L.height !== v.h) { L.width = v.w; L.height = v.h; }
      c.clearRect(0, 0, v.w, v.h);
      c.globalCompositeOperation = 'lighter';
      if (auroraK > 0.03) this.aurora(c, v, time, auroraK);
      if (starK > 0.03) { this.stars(c, v, time, starK); this.moon(c, v, env, time, starK); }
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

  /** the moon at a given phase (0 new, 0.5 full): pale, with soft craters and faint earthshine */
  private moonSprite(q: number): HTMLCanvasElement {
    let cv = this.moons.get(q);
    if (cv) return cv;
    const R = 8, S = R * 2 + 2;
    cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const c = cv.getContext('2d')!;
    const img = c.createImageData(S, S);
    const phase = q / 32, k = Math.cos(2 * Math.PI * phase);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const nx = (x + 0.5 - S / 2) / R, ny = (y + 0.5 - S / 2) / R, rr = nx * nx + ny * ny;
      if (rr > 1) continue;
      const half = Math.sqrt(1 - ny * ny);
      const lit = phase < 0.5 ? nx > k * half : nx < -k * half;
      const crater = vnoise(x / 2.6, y / 2.6, 551) > 0.62 ? 0.84 : 1;
      const limb = 1 - 0.18 * rr;
      const i = (y * S + x) * 4;
      if (lit) { img.data[i] = 248 * crater * limb; img.data[i + 1] = 244 * crater * limb; img.data[i + 2] = 222 * crater * limb; img.data[i + 3] = 255; }
      else { img.data[i] = 120; img.data[i + 1] = 136; img.data[i + 2] = 170; img.data[i + 3] = 34; }
    }
    c.putImageData(img, 0, 0);
    this.moons.set(q, cv);
    return cv;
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

  /** the moon's reflection, trembling on the ripples, with a halo and glints scattered around it */
  private moon(c: CanvasRenderingContext2D, v: View, env: Environment, time: number, k: number) {
    const phase = this.moonPhase(env);
    const fullness = 1 - Math.abs(phase - 0.5) * 2;           // 0 new moon, 1 full
    if (fullness < 0.06) return;
    const mx = Math.round(v.w * 0.72), my = Math.round(v.h * 0.2);
    const halo = 60 + 50 * fullness;
    c.globalAlpha = 0.22 * k * fullness;
    c.drawImage(this.glow(), mx - halo / 2, my - halo / 2, halo, halo);
    const sp = this.moonSprite(Math.round(phase * 32) % 32);
    c.globalAlpha = k;
    for (let row = 0; row < sp.height; row++) {
      const off = Math.round(Math.sin(time * 1.6 + row * 0.9) * 0.8 + Math.sin(time * 0.7 + row * 0.3) * 0.6);
      c.drawImage(sp, 0, row, sp.width, 1, mx - sp.width / 2 + off, my - sp.height / 2 + row, sp.width, 1);
    }
    // glints: the moonlight broken by the ripples
    c.fillStyle = 'rgb(236,240,255)';
    for (let i = 0; i < 26; i++) {
      const a = hash2(i, 1, 552) * Math.PI * 2, d = 10 + hash2(i, 2, 552) * 34 * (0.6 + fullness * 0.6);
      const tw = Math.sin(time * (2 + hash2(i, 3, 552) * 3) + i * 7);
      if (tw < 0.4) continue;
      c.globalAlpha = k * fullness * (tw - 0.4) * 1.2;
      c.fillRect(Math.round(mx + Math.cos(a) * d * 1.3), Math.round(my + Math.sin(a) * d * 0.7), tw > 0.85 ? 2 : 1, 1);
    }
    c.globalAlpha = 1;
  }

  /** stars reflected on the water: fixed on screen, twinkling, a few brighter crosses */
  private stars(c: CanvasRenderingContext2D, v: View, time: number, k: number) {
    const n = Math.round(v.w * v.h / 1100);
    for (let i = 0; i < n; i++) {
      const x = Math.floor(hash2(i, 7, 553) * v.w), y = Math.floor(hash2(i, 8, 553) * v.h);
      const h = hash2(i, 9, 553), tw = 0.55 + 0.45 * Math.sin(time * (0.8 + h * 2.4) + h * 40);
      const col = h < 0.15 ? '255,236,200' : h < 0.3 ? '200,220,255' : '240,244,255';
      c.fillStyle = `rgba(${col},${(k * tw * (0.35 + 0.65 * hash2(i, 10, 553))).toFixed(3)})`;
      const jx = Math.sin(time * 1.3 + y * 0.4) > 0.92 ? 1 : 0;           // a ripple shifts it
      c.fillRect(x + jx, y, 1, 1);
      if (h > 0.93) {
        c.fillStyle = `rgba(${col},${(k * tw * 0.45).toFixed(3)})`;
        c.fillRect(x + jx - 1, y, 1, 1); c.fillRect(x + jx + 1, y, 1, 1); c.fillRect(x + jx, y - 1, 1, 1); c.fillRect(x + jx, y + 1, 1, 1);
      }
    }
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
   * Summer festival nights: rockets climb and burst high above, mirrored on the pond: peonies,
   * golden willows drooping slowly, rings, two-tone bursts; each lights the water for an instant,
   * and its soft boom arrives a moment later.
   */
  private fireworks(c: CanvasRenderingContext2D, v: View, dt: number, on: number) {
    this.fwT -= dt;
    if (on && this.fwT <= 0) {
      const salvo = Math.random() < 0.25 ? 3 : 1;
      this.fwT = salvo > 1 ? 4 + Math.random() * 3 : 1.4 + Math.random() * 3.6;
      for (let i = 0; i < salvo; i++) {
        const col = FW_COLS[Math.floor(Math.random() * FW_COLS.length)], col2 = FW_COLS[Math.floor(Math.random() * FW_COLS.length)];
        this.rockets.push({ x: v.w * (0.12 + 0.76 * Math.random()), y: v.h + 4 + i * 30, vy: -v.h * (0.85 + Math.random() * 0.25), ty: v.h * (0.1 + 0.38 * Math.random()), kind: Math.floor(Math.random() * 4), col, col2 });
      }
    }
    // rockets: a small rising spark with a faint tail
    for (const r of this.rockets) {
      r.y += r.vy * dt; r.vy *= 1 - dt * 0.6;
      c.globalAlpha = 0.7;
      c.fillStyle = 'rgb(255,220,170)';
      c.fillRect(Math.round(r.x), Math.round(r.y), 1, 2);
      c.globalAlpha = 0.25;
      c.fillRect(Math.round(r.x), Math.round(r.y) + 2, 1, 4);
      if (r.y <= r.ty) this.burst(r);
    }
    this.rockets = this.rockets.filter(r => r.y > r.ty);
    // flashes on the water
    for (const f of this.flashes) {
      f.age += dt;
      c.globalAlpha = 0.3 * Math.max(0, 1 - f.age / 0.35);
      const s = 90;
      c.drawImage(this.glow(), f.x - s / 2, f.y - s / 2, s, s);
    }
    this.flashes = this.flashes.filter(f => f.age < 0.35);
    // sparks with short fading trails
    for (const p of this.sparks) {
      p.age += dt;
      p.vx *= 1 - p.drag * dt; p.vy = p.vy * (1 - p.drag * dt) + 16 * dt;
      p.tx.unshift(p.x); p.ty.unshift(p.y);
      if (p.tx.length > 5) { p.tx.pop(); p.ty.pop(); }
      p.x += p.vx * dt; p.y += p.vy * dt;
      const u = p.age / p.life, a = u < 0.7 ? 1 : (1 - u) / 0.3;
      const flick = u > 0.6 && Math.random() < 0.3 ? 0.3 : 1;   // crackling at the end
      c.fillStyle = `rgb(${p.col[0]},${p.col[1]},${p.col[2]})`;
      for (let i = 0; i < p.tx.length; i++) {
        c.globalAlpha = a * 0.35 * (1 - i / p.tx.length);
        c.fillRect(Math.round(p.tx[i]), Math.round(p.ty[i]), 1, 1);
      }
      c.globalAlpha = a * flick;
      const big = u < 0.45 ? 2 : 1;
      c.fillRect(Math.round(p.x), Math.round(p.y), big, big);
    }
    this.sparks = this.sparks.filter(p => p.age < p.life);
    c.globalAlpha = 1;
  }

  private burst(r: Rocket) {
    const kinds = [
      { n: 80, sp: 78, life: 1.8, drag: 1.2 },     // peony
      { n: 70, sp: 64, life: 3, drag: 1.8 },       // golden willow
      { n: 56, sp: 82, life: 1.6, drag: 1.1 },     // ring
      { n: 90, sp: 74, life: 2, drag: 1.3 },       // two-tone
    ];
    const k = kinds[r.kind];
    const gold: [number, number, number] = [255, 196, 96];
    for (let i = 0; i < k.n; i++) {
      const a = (i / k.n) * Math.PI * 2 + Math.random() * 0.08;
      const s = r.kind === 2 ? k.sp : k.sp * (0.35 + 0.65 * Math.sqrt(Math.random()));
      const col = r.kind === 1 ? gold : r.kind === 3 && i % 2 ? r.col2 : r.col;
      this.sparks.push({ x: r.x, y: r.ty, vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.85, age: 0, life: k.life * (0.8 + Math.random() * 0.4), col, drag: k.drag, tx: [], ty: [] });
    }
    if (this.sparks.length > 900) this.sparks.splice(0, this.sparks.length - 900);
    this.flashes.push({ x: r.x, y: r.ty, age: 0, col: r.col });
    this.onBurst?.(0.4 + Math.random() * 0.9, r.kind === 1 ? 1.2 : 1);
  }

  // ------------------------------------------------------------------ rainbow
  private rainbow(c: CanvasRenderingContext2D, v: View, time: number, k: number) {
    const cols = ['255,70,70', '255,150,60', '255,230,80', '90,220,110', '80,170,255', '110,100,240', '180,90,230'];
    const cx = v.w * 0.1, cy = v.h * 1.12, R = v.h * 0.92;
    c.lineWidth = 2.2;
    for (let i = 0; i < cols.length; i++) {
      const shimmer = 0.85 + 0.15 * Math.sin(time * 0.8 + i);
      c.strokeStyle = `rgba(${cols[i]},${(0.2 * k * shimmer).toFixed(3)})`;
      c.beginPath();
      c.arc(cx, cy, R - i * 2.2, Math.PI * 1.08, Math.PI * 1.92);
      c.stroke();
    }
  }

  // ------------------------------------------------------------------ golden hours, dawn rays
  /** warm light raking the water at sunrise and sunset, and shafts of sunlight at dawn */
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
    // dawn: long shafts fanning out from the rising sun
    if (dawn > 0.01) {
      ctx.globalCompositeOperation = 'lighter';
      const sx = v.w * 1.15, sy = -v.h * 0.25, a0 = Math.PI * 0.62;
      for (let i = 0; i < 7; i++) {
        const a = a0 + i * 0.075 + Math.sin(env.dayT * 900 + i) * 0.004, spread = 0.018 + 0.012 * hash2(i, 1, 580);
        const len = v.h * 1.8;
        const gr = ctx.createLinearGradient(sx, sy, sx + Math.cos(a) * len, sy + Math.sin(a) * len);
        gr.addColorStop(0, `rgba(255,214,150,${(0.1 * dawn * (1 - w.cloud)).toFixed(3)})`);
        gr.addColorStop(1, 'rgba(255,214,150,0)');
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(a - spread) * len, sy + Math.sin(a - spread) * len);
        ctx.lineTo(sx + Math.cos(a + spread) * len, sy + Math.sin(a + spread) * len);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // ------------------------------------------------------------------ cloud shadows
  /** big soft cloud shapes (tileable), used as their shadows */
  private shadows(): HTMLCanvasElement {
    if (this.shadowTex) return this.shadowTex;
    const S = 256, cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const c = cv.getContext('2d')!;
    const img = c.createImageData(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      // tileable noise: sample on a torus
      const ax = (x / S) * Math.PI * 2, ay = (y / S) * Math.PI * 2;
      const n = vnoise(Math.cos(ax) * 2.2 + 5, Math.sin(ax) * 2.2 + Math.cos(ay) * 2.2, 590) * 0.6 + vnoise(Math.sin(ay) * 4.4 + 9, Math.cos(ax) * 4.4, 591) * 0.4;
      const a = clamp((n - 0.52) / 0.12, 0, 1);
      const i = (y * S + x) * 4;
      img.data[i] = 14; img.data[i + 1] = 30; img.data[i + 2] = 40; img.data[i + 3] = a * 255;
    }
    c.putImageData(img, 0, 0);
    return (this.shadowTex = cv);
  }

  /** cloud shadows sliding over the pond on cloudy days (drawn over the koi and the pads) */
  drawCloudShadows(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number) {
    const w = env.weather;
    const k = clamp((w.cloud - 0.15) / 0.5, 0, 1) * env.daylight * (1 - w.rain * 0.6);
    if (k <= 0.02) return;
    const tex = this.shadows(), T = 512;
    const ox = ((time * 9 - v.camX * v.ppu) % T + T) % T, oy = ((time * 4 - v.camY * v.ppu) % T + T) % T;
    ctx.globalAlpha = 0.28 * k;
    for (let y = -T + oy; y < v.h; y += T) for (let x = -T + ox; x < v.w; x += T) ctx.drawImage(tex, Math.round(x), Math.round(y), T, T);
    ctx.globalAlpha = 1;
  }
}
