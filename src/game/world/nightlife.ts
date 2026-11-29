import { TAU, type RGB } from '../../core/math';
import type { KoiBody } from '../koi/body';
import type { View } from '../koi/render';
import type { Particles } from '../particles';
import { biomeAt, type BiomeW } from './biomes';
import { seasonal } from './decor';
import type { Environment } from './environment';

interface Fly { x: number; y: number; h: number; vx: number; vy: number; ph: number; sp: number; orbit: number }
interface Mote { ox: number; oy: number; x: number; y: number; vx: number; vy: number; flash: number; ph: number }
interface School { x: number; y: number; vx: number; vy: number; motes: Mote[]; col: RGB; follow: boolean; cool: number; home: { x: number; y: number }; fade: number }

const tmpW = {} as BiomeW;
/** where luminous plankton lives */
const sea = (w: BiomeW) => w.deep + w.reef + w.kelp + w.crystal + w.frost + w.beach + w.zen;
const PLANKTON: RGB[] = [[110, 228, 255], [120, 255, 214], [150, 190, 255]];

/**
 * What lights up the pond at night:
 * - fireflies (spring and summer nights), drifting, blinking, mirrored on the water, and gently
 *   following the koi when it passes by;
 * - schools of luminous plankton (sea-like biomes): they swirl as one, follow the koi like a school
 *   while it stays close (and lose it if it swims off too fast), and part around it with a flash
 *   of light when it swims through them;
 * - the deep lake's water itself, sparkling blue in the koi's wake.
 */
export class NightLife {
  private flies: Fly[] = [];
  private schools: School[] = [];
  private glowCv: HTMLCanvasElement | null = null;
  private spawnT = 0;

  private glow(): HTMLCanvasElement {
    if (this.glowCv) return this.glowCv;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 32;
    const c = cv.getContext('2d')!;
    const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 32, 32);
    return (this.glowCv = cv);
  }

  /** drawn after the night tint, additive */
  draw(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number, dt: number, player: KoiBody, others: KoiBody[], floorW: BiomeW, particles: Particles) {
    const night = 1 - env.daylight;
    const sx = (x: number) => (x - v.camX) * v.ppu + v.w / 2, sy = (y: number) => (y - v.camY) * v.ppu + v.h / 2;
    ctx.globalCompositeOperation = 'lighter';
    this.fireflies(ctx, v, env, time, dt, player, night, sx, sy);
    this.plankton(ctx, v, env, time, dt, player, others, night, sx, sy);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    // the deep lake sparkles in the koi's wake
    const deepK = floorW.deep * Math.max(0, night - 0.3) / 0.7;
    const sp = Math.min(1, Math.abs(player.speed) / 60);
    if (deepK > 0.05 && Math.random() < dt * 70 * deepK * (0.15 + sp)) {
      const n = player.rx.length, i = Math.floor(Math.random() * n);
      const side = Math.random() < 0.5 ? -1 : 1, a = player.heading + side * Math.PI / 2;
      const off = player.length * 0.12 + Math.random() * 4;
      const col: RGB = Math.random() < 0.6 ? [90, 200, 255] : [140, 255, 230];
      particles.add(player.rx[i] + Math.cos(a) * off, player.ry[i] + Math.sin(a) * off, Math.cos(a) * (4 + Math.random() * 6), Math.sin(a) * (4 + Math.random() * 6), 0.7 + Math.random() * 0.8, col, 1);
    }
  }

  // ------------------------------------------------------------------ fireflies
  private fireflies(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number, dt: number, player: KoiBody, night: number, sx: (x: number) => number, sy: (y: number) => number) {
    const warm = seasonal(env, [0.55, 1, 0.12, 0]);
    const vw = v.w / v.ppu, vh = v.h / v.ppu;
    const want = Math.round(Math.max(0, night - 0.35) / 0.65 * warm * 24 * (1 - env.weather.rain));
    while (this.flies.length < want) this.flies.push({ x: v.camX + (Math.random() - 0.5) * vw, y: v.camY + (Math.random() - 0.5) * vh, h: 6 + Math.random() * 10, vx: 0, vy: 0, ph: Math.random() * TAU, sp: 0.6 + Math.random() * 0.8, orbit: 22 + Math.random() * 40 });
    if (this.flies.length > want) this.flies.length = want;
    if (!this.flies.length) return;
    const g = this.glow();
    for (const f of this.flies) {
      // wander, and drift gently around the koi when it is near
      let ax = Math.cos(time * 0.4 * f.sp + f.ph) * 10, ay = Math.sin(time * 0.33 * f.sp + f.ph * 2) * 10;
      const dx = player.x - f.x, dy = player.y - f.y, d = Math.hypot(dx, dy);
      if (d < 150) {
        const a = time * 0.3 * f.sp + f.ph;
        const tx = player.x + Math.cos(a) * f.orbit - f.x, ty = player.y + Math.sin(a) * f.orbit - f.y;
        ax += tx * 0.5; ay += ty * 0.5;
      }
      f.vx += (ax - f.vx * 0.9) * dt; f.vy += (ay - f.vy * 0.9) * dt;
      const s = Math.hypot(f.vx, f.vy);
      if (s > 34) { f.vx *= 34 / s; f.vy *= 34 / s; }
      f.x += f.vx * dt; f.y += f.vy * dt;
      if (Math.abs(f.x - v.camX) > vw * 0.65) f.x = v.camX + (Math.random() - 0.5) * vw;
      if (Math.abs(f.y - v.camY) > vh * 0.65) f.y = v.camY + (Math.random() - 0.5) * vh;
      const blink = Math.pow(Math.max(0, Math.sin(time * 1.6 * f.sp + f.ph * 3)), 3);
      if (blink < 0.02) continue;
      const x = Math.round(sx(f.x)), y = Math.round(sy(f.y));
      // its reflection on the water, a little below and trembling
      ctx.globalAlpha = 0.28 * blink;
      ctx.fillStyle = 'rgb(200,255,130)';
      ctx.fillRect(x + Math.round(Math.sin(time * 3 + f.ph)), y + Math.round(f.h), 1, 1);
      ctx.globalAlpha = 0.45 * blink;
      ctx.drawImage(g, x - 6, y - 6, 12, 12);
      ctx.globalAlpha = blink;
      ctx.fillStyle = 'rgb(232,255,150)';
      ctx.fillRect(x, y, 1, 1);
    }
  }

  // ------------------------------------------------------------------ plankton
  private plankton(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number, dt: number, player: KoiBody, others: KoiBody[], night: number, sx: (x: number) => number, sy: (y: number) => number) {
    const vw = v.w / v.ppu, vh = v.h / v.ppu;
    // new schools appear around the koi at night in sea-like waters
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = 4;
      if (night > 0.55 && this.schools.length < 2 && env.weather.rain < 0.5) {
        const a = Math.random() * TAU, d = 90 + Math.random() * 90;
        const x = player.x + Math.cos(a) * d, y = player.y + Math.sin(a) * d;
        if (sea(biomeAt(x, y, tmpW, true)) > 0.6) this.schools.push(this.makeSchool(x, y));
      }
    }
    const g = this.glow();
    const LOSE = 200, FOLLOW = 120;
    for (const s of this.schools) {
      s.fade = Math.min(1, s.fade + dt * 0.4);
      s.cool = Math.max(0, s.cool - dt);
      const dp = Math.hypot(player.x - s.x, player.y - s.y);
      if (s.follow && dp > LOSE) { s.follow = false; s.cool = 6; s.home = { x: s.x, y: s.y }; }   // it swam off too fast
      else if (!s.follow && s.cool <= 0 && dp < FOLLOW) s.follow = true;
      // the school's heart: trails just behind the koi, or idles around its home
      let tx: number, ty: number, maxSp: number;
      if (s.follow) {
        tx = player.x - Math.cos(player.heading) * (player.length * 0.9 + 14); ty = player.y - Math.sin(player.heading) * (player.length * 0.9 + 14);
        maxSp = 75;
      } else {
        tx = s.home.x + Math.cos(time * 0.15) * 30; ty = s.home.y + Math.sin(time * 0.12) * 30;
        maxSp = 18;
      }
      s.vx += ((tx - s.x) * 1.4 - s.vx * 1.6) * dt; s.vy += ((ty - s.y) * 1.4 - s.vy * 1.6) * dt;
      const sp = Math.hypot(s.vx, s.vy);
      if (sp > maxSp) { s.vx *= maxSp / sp; s.vy *= maxSp / sp; }
      s.x += s.vx * dt; s.y += s.vy * dt;
      // bodies the motes must avoid
      const bodies = [player, ...others.filter(b => Math.abs(b.x - s.x) < 160 && Math.abs(b.y - s.y) < 160)];
      const swirl = time * 0.25;
      const cs = Math.cos(swirl), sn = Math.sin(swirl);
      for (const m of s.motes) {
        const px = s.x + m.ox * cs - m.oy * sn, py = s.y + m.ox * sn + m.oy * cs;
        let ax = (px - m.x) * 3 - m.vx * 2.2 + Math.sin(time * 1.3 + m.ph) * 8;
        let ay = (py - m.y) * 3 - m.vy * 2.2 + Math.cos(time * 1.1 + m.ph * 2) * 8;
        for (const b of bodies) {
          const R = b.length * 0.32 + 9;
          for (let i = 0; i < b.rx.length; i += 2) {
            const dx = m.x - b.rx[i], dy = m.y - b.ry[i], d = Math.hypot(dx, dy);
            if (d < R && d > 0.01) {
              const push = (1 - d / R) * 900;
              ax += dx / d * push; ay += dy / d * push;
              m.flash = Math.min(1, m.flash + dt * 6);
            }
          }
        }
        m.vx += ax * dt; m.vy += ay * dt;
        m.x += m.vx * dt; m.y += m.vy * dt;
        m.flash = Math.max(0, m.flash - dt * 0.9);
      }
      // draw: a faint cloud, then every mote (brighter when stirred)
      const k = s.fade * Math.max(0, night - 0.35) / 0.65;
      if (k <= 0.01) continue;
      const c = s.col;
      ctx.globalAlpha = 0.12 * k;
      ctx.drawImage(g, Math.round(sx(s.x) - 40), Math.round(sy(s.y) - 40), 80, 80);
      for (const m of s.motes) {
        const x = Math.round(sx(m.x)), y = Math.round(sy(m.y));
        if (x < -2 || y < -2 || x > v.w + 2 || y > v.h + 2) continue;
        const tw = 0.55 + 0.45 * Math.sin(time * 2.4 + m.ph * 5);
        ctx.globalAlpha = k * Math.min(1, 0.4 * tw + m.flash);
        ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
        ctx.fillRect(x, y, 1, 1);
        if (m.flash > 0.25) {
          ctx.globalAlpha = k * m.flash * 0.55;
          ctx.drawImage(g, x - 4, y - 4, 9, 9);
        }
      }
    }
    // schools fade away by day, and are forgotten far behind
    this.schools = this.schools.filter(s => {
      if (night < 0.4) s.fade -= dt * 0.5;
      return s.fade > 0 && Math.abs(s.x - v.camX) < vw * 2.5 && Math.abs(s.y - v.camY) < vh * 2.5;
    });
  }

  private makeSchool(x: number, y: number): School {
    const n = 70 + Math.floor(Math.random() * 40);
    const motes: Mote[] = [];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * (22 + Math.random() * 14);
      const ox = Math.cos(a) * r * 1.3, oy = Math.sin(a) * r * 0.8;
      motes.push({ ox, oy, x: x + ox, y: y + oy, vx: 0, vy: 0, flash: 0, ph: Math.random() * TAU });
    }
    return { x, y, vx: 0, vy: 0, motes, col: PLANKTON[Math.floor(Math.random() * PLANKTON.length)], follow: false, cool: 0, home: { x, y }, fade: 0 };
  }
}

