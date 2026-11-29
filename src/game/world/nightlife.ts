import { TAU, type RGB } from '../../core/math';
import type { KoiBody } from '../koi/body';
import type { View } from '../koi/render';
import type { Particles } from '../particles';
import type { BiomeW } from './biomes';
import { seasonal } from './decor';
import type { Environment } from './environment';

interface Fly { x: number; y: number; h: number; vx: number; vy: number; ph: number; sp: number; orbit: number }


/**
 * What lights up the pond at night:
 * - fireflies (spring and summer nights), drifting, blinking, mirrored on the water, and gently
 *   following the koi when it passes by;
 * - the deep lake's water itself, sparkling blue in the koi's wake.
 */
export class NightLife {
  private flies: Fly[] = [];
  private glowCv: HTMLCanvasElement | null = null;

  private glow(): HTMLCanvasElement {
    if (this.glowCv) return this.glowCv;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 32;
    const c = cv.getContext('2d')!;
    const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(170,255,90,1)');
    g.addColorStop(0.3, 'rgba(130,255,70,0.4)');
    g.addColorStop(1, 'rgba(110,240,60,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 32, 32);
    return (this.glowCv = cv);
  }

  /** drawn after the night tint, additive */
  draw(ctx: CanvasRenderingContext2D, v: View, env: Environment, time: number, dt: number, player: KoiBody, _others: KoiBody[], floorW: BiomeW, particles: Particles) {
    const night = 1 - env.daylight;
    const sx = (x: number) => (x - v.camX) * v.ppu + v.w / 2, sy = (y: number) => (y - v.camY) * v.ppu + v.h / 2;
    ctx.globalCompositeOperation = 'lighter';
    this.fireflies(ctx, v, env, time, dt, player, night, sx, sy);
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
      ctx.fillStyle = 'rgb(120,240,70)';
      ctx.fillRect(x + Math.round(Math.sin(time * 3 + f.ph)), y + Math.round(f.h), 1, 1);
      ctx.globalAlpha = 0.45 * blink;
      ctx.drawImage(g, x - 6, y - 6, 12, 12);
      ctx.globalAlpha = blink;
      ctx.fillStyle = 'rgb(190,255,110)';
      ctx.fillRect(x, y, 1, 1);
    }
  }
}
