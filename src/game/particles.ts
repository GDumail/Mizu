import { TAU, type RGB } from '../core/math';
import type { View } from './koi/render';
import { PixelLayer } from './world/surface';

/** kind 0: dot, 1: 4-point star, 2: homing spark (flies to target), 3: flow streak (follows its velocity) */
interface P { x: number; y: number; vx: number; vy: number; age: number; life: number; c: RGB; kind: 0 | 1 | 2 | 3; tx?: () => [number, number] }

/** Lightweight world-space pixel particles (sparkles, capture bursts, falling stars). */
export class Particles {
  list: P[] = [];
  cap = 600;
  private layer = new PixelLayer();

  add(x: number, y: number, vx: number, vy: number, life: number, c: RGB, kind: 0 | 1 | 2 | 3 = 0, tx?: () => [number, number]) {
    if (this.list.length > this.cap) this.list.shift();
    this.list.push({ x, y, vx, vy, age: 0, life, c, kind, tx });
  }

  burst(x: number, y: number, n: number, speed: number, c: RGB, kind: 0 | 1 = 0) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, s = speed * (0.3 + Math.random() * 0.7);
      this.add(x, y, Math.cos(a) * s, Math.sin(a) * s, 0.6 + Math.random() * 0.8, c, kind);
    }
  }

  update(dt: number) {
    for (const p of this.list) {
      p.age += dt;
      if (p.kind === 2 && p.tx) {
        const [tx, ty] = p.tx();
        const k = Math.min(1, p.age / p.life);
        // accelerate toward the target, curving in
        p.vx += ((tx - p.x) * (2 + k * 14) - p.vx) * dt * 3;
        p.vy += ((ty - p.y) * (2 + k * 14) - p.vy) * dt * 3;
      } else if (p.kind !== 3) {
        p.vx *= 1 - dt * 1.8; p.vy *= 1 - dt * 1.8;
      }
      p.x += p.vx * dt; p.y += p.vy * dt;
    }
    this.list = this.list.filter(p => p.age < p.life);
  }

  draw(ctx: CanvasRenderingContext2D, v: View) {
    if (!this.list.length) return;
    const L = this.layer;
    L.resize(v.w, v.h);
    L.clear();
    for (const p of this.list) {
      const x = Math.round((p.x - v.camX) * v.ppu + v.w / 2), y = Math.round((p.y - v.camY) * v.ppu + v.h / 2);
      const f = 1 - p.age / p.life;
      const tw = p.kind === 1 ? 0.6 + 0.4 * Math.sin(p.age * 18 + p.x) : 1;
      const a = 255 * Math.min(1, f * 2) * tw;
      const c = p.c;
      if (p.kind === 3) {
        // streak: bright head, fading tail along the direction of travel; fades in and out
        const sp = Math.hypot(p.vx, p.vy) || 1;
        const ux = p.vx / sp, uy = p.vy / sp;
        const env = Math.min(1, p.age / 0.4, (p.life - p.age) / 0.6);
        const n = Math.max(5, Math.round(sp * v.ppu * 0.22));
        for (let k = 0; k < n; k++) L.put(x - ux * k, y - uy * k, c[0], c[1], c[2], 200 * env * (1 - k / n));
        continue;
      }
      L.put(x, y, c[0], c[1], c[2], a);
      if (p.kind === 1 && f > 0.3) {
        const a2 = a * 0.55;
        L.put(x + 1, y, c[0], c[1], c[2], a2); L.put(x - 1, y, c[0], c[1], c[2], a2);
        L.put(x, y + 1, c[0], c[1], c[2], a2); L.put(x, y - 1, c[0], c[1], c[2], a2);
      }
    }
    ctx.globalCompositeOperation = 'lighter';
    L.flush(ctx);
    ctx.globalCompositeOperation = 'source-over';
  }
}
