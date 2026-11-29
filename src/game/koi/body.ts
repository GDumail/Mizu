import { angleDiff, clamp, damp, TAU } from '../../core/math';

/** Number of spine joints for the body and for the tail fin extension. */
export const BODY_PTS = 14;
export const TAIL_PTS = 4;
export const TAIL_LEN = 0.26; // tail fin length relative to body length

/**
 * Physically driven koi body: a follow-the-leader spine with joint limits,
 * plus a carangiform travelling wave applied at render time.
 */
export class KoiBody {
  x: number; y: number;
  heading: number;
  speed = 0;
  turnVel = 0;
  phase = Math.random() * TAU;
  thrust = 0;          // 0..1 smoothed propulsion effort
  finPhase = Math.random() * TAU;
  length: number;
  depth = 0.45;        // 0 = surface, 1 = floor
  /** width multiplier relative to the genome's proportions (< 1 = longer, slimmer koi) */
  aspect = 1;
  /** spine positions (world), head first */
  px: Float32Array; py: Float32Array;
  /** render spine with wave applied */
  rx: Float32Array; ry: Float32Array;
  seg: Float32Array;   // segment rest lengths

  constructor(x: number, y: number, heading: number, length: number) {
    this.x = x; this.y = y; this.heading = heading; this.length = length;
    const n = BODY_PTS + TAIL_PTS;
    this.px = new Float32Array(n); this.py = new Float32Array(n);
    this.rx = new Float32Array(n); this.ry = new Float32Array(n);
    this.seg = new Float32Array(n);
    this.setLength(length);
    for (let i = 0; i < n; i++) {
      const d = this.uAt(i) * length;
      this.px[i] = x - Math.cos(heading) * d;
      this.py[i] = y - Math.sin(heading) * d;
    }
  }

  /** u coordinate (head 0 → tail tip 1+TAIL_LEN) of joint i */
  uAt(i: number) {
    return i < BODY_PTS ? i / (BODY_PTS - 1) : 1 + ((i - BODY_PTS + 1) / TAIL_PTS) * TAIL_LEN;
  }

  setLength(len: number) {
    this.length = len;
    for (let i = 1; i < this.seg.length; i++) this.seg[i] = (this.uAt(i) - this.uAt(i - 1)) * len;
  }

  /**
   * dirX/dirY: desired direction, magnitude 0..1 is the desired effort.
   * maxSpeed in world units / s.
   */
  update(dt: number, dirX: number, dirY: number, maxSpeed: number, time: number, turnMul = 1, glide = 0) {
    const mag = clamp(Math.hypot(dirX, dirY), 0, 1);
    const L = this.length;

    if (mag > 0.05) {
      const want = Math.atan2(dirY, dirX);
      const diff = angleDiff(this.heading, want);
      // tighter turns at low speed, wide arcs at high speed
      const maxTurn = (4.2 - 2.0 * clamp(this.speed / maxSpeed, 0, 1)) * turnMul;
      const targetTurn = clamp(diff * 5 * turnMul, -maxTurn, maxTurn);
      this.turnVel = damp(this.turnVel, targetTurn, 7, dt);
      // fish slow down when turning hard
      const turnPenalty = 1 - 0.55 * clamp(Math.abs(diff) / Math.PI, 0, 1);
      const target = mag * maxSpeed * turnPenalty;
      this.speed = damp(this.speed, target, target > this.speed ? 2.2 : 1.1 / (1 + glide), dt);
      this.thrust = damp(this.thrust, mag * (0.55 + 0.45 * Math.abs(diff) / Math.PI), 4, dt);
    } else {
      // glide and come to rest
      this.turnVel = damp(this.turnVel, 0, 3, dt);
      this.speed = damp(this.speed, 0, 0.9 / (1 + glide), dt);
      this.thrust = damp(this.thrust, 0, 2.5, dt);
    }
    this.heading += this.turnVel * dt;

    this.x += Math.cos(this.heading) * this.speed * dt;
    this.y += Math.sin(this.heading) * this.speed * dt;

    // tail beat frequency follows effort; a lazy idle beat remains
    const sp = this.speed / L;
    this.phase += dt * (2.1 + sp * 3.2 + this.thrust * 4.5);
    this.finPhase += dt * (1.6 + (1 - clamp(sp, 0, 1)) * 1.6);

    this.solve(time);
  }

  private solve(time: number) {
    const n = this.px.length;
    const { px, py, seg } = this;
    px[0] = this.x; py[0] = this.y;
    let prevAng = this.heading;
    for (let i = 1; i < n; i++) {
      let dx = px[i - 1] - px[i], dy = py[i - 1] - py[i];
      let ang = Math.atan2(dy, dx);
      // joint limit keeps the spine supple but never kinked
      const lim = i < BODY_PTS ? 0.22 : 0.3;
      const d = angleDiff(prevAng, ang);
      if (d > lim) ang = prevAng + lim; else if (d < -lim) ang = prevAng - lim;
      px[i] = px[i - 1] - Math.cos(ang) * seg[i];
      py[i] = py[i - 1] - Math.sin(ang) * seg[i];
      prevAng = ang;
    }
    // travelling wave (amplitude grows toward the tail)
    const L = this.length;
    const amp = L * (0.028 + 0.075 * this.thrust + 0.02 * clamp(this.speed / L / 2, 0, 1));
    const breath = 0.004 * L * Math.sin(time * 0.9);
    for (let i = 0; i < n; i++) {
      const u = this.uAt(i);
      const ia = Math.max(0, i - 1), ib = Math.min(n - 1, i + 1);
      let tx = px[ia] - px[ib], ty = py[ia] - py[ib];
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl; ty /= tl;
      const env = 0.12 + Math.pow(Math.min(u, 1.15), 1.7) * 1.0;
      const off = amp * env * Math.sin(this.phase - u * 5.4) + breath * u;
      this.rx[i] = px[i] - ty * off;
      this.ry[i] = py[i] + tx * off;
    }
  }

  /** teleport (keeps the spine straight) */
  place(x: number, y: number) {
    const dx = x - this.x, dy = y - this.y;
    this.x = x; this.y = y;
    for (let i = 0; i < this.px.length; i++) { this.px[i] += dx; this.py[i] += dy; }
  }
}
