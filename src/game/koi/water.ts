import { damp, vnoise } from '../../core/math';
import type { Surface } from '../world/surface';
import type { KoiBody } from './body';

/** A koi as the water sees it: its body, how deep it swims, and the marks it leaves. */
export interface WaterKoi { body: KoiBody; depth: number; baseDepth: number; kissT: number; wakeAcc?: number; crestAcc?: number }

/**
 * Koi drift slowly up and down; sometimes one rises to kiss the surface, leaving a ring and a few
 * bubbles. `bubbles`: how eager its bubbles are on the way up; `kissed` runs when it touches the
 * surface (the open pond plays a soft "plip").
 */
export function swimDepth(surface: Surface, f: WaterKoi, dt: number, time: number, seed: number, bubbles = 2, kissed?: () => void) {
  const b = f.body;
  f.kissT -= dt;
  const rising = f.kissT < 1.4 && f.kissT > 0;
  const wander = (vnoise(time * 0.06, seed + 9) - 0.5) * 0.3;
  const target = rising ? 0.03 : Math.max(0.08, Math.min(0.85, f.baseDepth + wander));
  f.depth = damp(f.depth, target, rising ? 2.2 : 0.5, dt);
  // rising towards the surface: a few bubbles escape from its mouth
  if (rising && f.depth < 0.3 && Math.random() < dt * bubbles) {
    surface.bubble(b.x + Math.cos(b.heading) * b.length * 0.08, b.y + Math.sin(b.heading) * b.length * 0.08, 1 + Math.floor(Math.random() * 2), b.length * 0.06);
  }
  if (f.kissT <= 0) {
    if (f.depth < 0.12) {
      surface.bubble(b.x + Math.cos(b.heading) * b.length * 0.08, b.y + Math.sin(b.heading) * b.length * 0.08, 3 + Math.floor(Math.random() * 4), b.length * 0.1);
      surface.ripple(b.x + Math.cos(b.heading) * b.length * 0.06, b.y + Math.sin(b.heading) * b.length * 0.06, b.length * 0.35, 0.9, 1.6);
      kissed?.();
    }
    f.kissT = 6 + Math.random() * 14;
  }
}

/** Continuous V wake from the koi's head; spacing follows distance travelled, strength follows speed and depth. */
export function emitWake(surface: Surface, f: WaterKoi, dt: number, speedNorm: number, fade = 1) {
  const b = f.body;
  const s = Math.min(1.4, Math.max(0, speedNorm));
  if (s < 0.08) { f.wakeAcc = 0; return; }
  f.wakeAcc = (f.wakeAcc ?? 0) + b.speed * dt;
  // one pair of dots every ~1.5 screen pixels travelled, whatever the zoom
  const step = 1.5;
  const strength = Math.min(1, s * 1.2) * (1 - f.depth * 0.75) * fade;
  let guard = 0;
  while (f.wakeAcc >= step && guard++ < 10) {
    f.wakeAcc -= step;
    // starts on both sides of the head (just behind the eyes), never in front of the koi
    surface.wake(b.rx[2], b.ry[2], b.heading, s, b.length, strength);
  }
  // transverse crests every half body length, and foam churned by the tail
  f.crestAcc = (f.crestAcc ?? 0) + b.speed * dt;
  if (f.crestAcc > b.length * 0.5) { f.crestAcc = 0; surface.crest(b.rx[13], b.ry[13], b.heading, s, b.length, strength); }
  const tail = b.rx.length - 1;
  if (Math.random() < dt * 35 * s * s) surface.churn(b.rx[tail], b.ry[tail], b.heading, s, b.length, strength * 0.8);
}
