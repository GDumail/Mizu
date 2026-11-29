import { hash2, TAU, type RGB } from '../../core/math';
import type { KoiBody } from '../koi/body';
import type { View } from '../koi/render';
import { biomeAt, type BiomeW } from './biomes';
import { seasonal } from './decor';
import type { Environment } from './environment';
import { PixelLayer, type Surface } from './surface';

const tmpW = {} as BiomeW;

interface Turtle { x: number; y: number; h: number; sp: number; len: number; seed: number; rest: number; t: number; fade: number }
interface Fish { x: number; y: number; vx: number; vy: number; ph: number }
interface Shoal { x: number; y: number; vx: number; vy: number; fish: Fish[]; col: RGB; t: number; fade: number }
interface Crab { x: number; y: number; dir: number; walk: number; pause: number; hide: number; seed: number; col: RGB }
interface Frog { state: 0 | 1 | 2; t: number; x: number; y: number; tx: number; ty: number; face: number; back: number }

/** pond creatures that live around the koi (ambient, they never get in the way) */
export interface FaunaCtx {
  v: View; env: Environment; time: number; dt: number;
  player: KoiBody; koi: KoiBody[]; surface: Surface;
  pads: { x: number; y: number; r: number; id: number; kind: number }[];
  plop: () => void;
}

/**
 * Life around the koi:
 * - turtles paddling slowly near the surface (they stop and rest when the koi lingers beside them);
 * - frogs sitting on lily pads, leaping into the water when the koi comes close;
 * - shoals of tiny medaka, swimming as one and parting around the koi before regrouping;
 * - crabs scuttling sideways on beaches, reefs and in the mangrove, burying themselves when
 *   the koi comes near; seahorses bobbing among the corals.
 */
export class Fauna {
  private turtles: Turtle[] = [];
  private shoals: Shoal[] = [];
  private crabs: Crab[] = [];
  private frogs = new Map<number, Frog>();
  private L = new PixelLayer();
  private spawnT = 0;

  private sx(v: View, x: number) { return (x - v.camX) * v.ppu + v.w / 2; }
  private sy(v: View, y: number) { return (y - v.camY) * v.ppu + v.h / 2; }

  /** a spot just outside the view, in the given biomes (null if none found quickly) */
  private edgeSpot(v: View, want: (w: BiomeW) => number, inside = false) {
    const hw = v.w / 2 / v.ppu, hh = v.h / 2 / v.ppu;
    for (let i = 0; i < 6; i++) {
      let x: number, y: number;
      if (inside) { x = v.camX + (Math.random() - 0.5) * hw * 1.6; y = v.camY + (Math.random() - 0.5) * hh * 1.6; }
      else {
        const a = Math.random() * TAU, d = Math.hypot(hw, hh) + 20;
        x = v.camX + Math.cos(a) * d; y = v.camY + Math.sin(a) * d;
      }
      if (want(biomeAt(x, y, tmpW)) > 0.55) return { x, y };
    }
    return null;
  }

  private spawn(c: FaunaCtx) {
    const { v, env } = c;
    const day = env.daylight, warm = seasonal(env, [1, 1, 0.75, 0.2]);
    if (this.turtles.length < 2 && warm > 0.3 && Math.random() < 0.35) {
      const p = this.edgeSpot(v, w => w.garden + w.lotus + w.mangrove + w.victoria + w.temple + w.sakura + w.ruins + w.bamboo);
      if (p) this.turtles.push({ x: p.x, y: p.y, h: Math.random() * TAU, sp: 6 + Math.random() * 5, len: 11 + Math.random() * 7, seed: Math.random(), rest: 0, t: 0, fade: 0 });
    }
    if (this.shoals.length < 2 && day > 0.25 && Math.random() < 0.5) {
      const p = this.edgeSpot(v, w => w.garden + w.lotus + w.zen + w.beach + w.stream + w.sakura + w.temple + w.victoria + w.frost);
      if (p) {
        const n = 14 + Math.floor(Math.random() * 16), fish: Fish[] = [];
        for (let i = 0; i < n; i++) fish.push({ x: p.x + (Math.random() - 0.5) * 20, y: p.y + (Math.random() - 0.5) * 20, vx: 0, vy: 0, ph: Math.random() * TAU });
        const gold = Math.random() < 0.6;
        this.shoals.push({ x: p.x, y: p.y, vx: 0, vy: 0, fish, col: gold ? [240, 176, 84] : [206, 216, 214], t: Math.random() * 100, fade: 0 });
      }
    }
    if (this.crabs.length < 5 && Math.random() < 0.6) {
      const p = this.edgeSpot(v, w => w.beach + w.reef + w.mangrove, true);
      if (p) this.crabs.push({ x: p.x, y: p.y, dir: Math.random() * TAU, walk: 0, pause: Math.random() * 2, hide: 1, seed: Math.random(), col: Math.random() < 0.7 ? [214, 92, 58] : [226, 150, 70] });
    }
  }

  // ================================================================ on the floor (under the water tint)
  drawFloor(ctx: CanvasRenderingContext2D, c: FaunaCtx) {
    const { v, time, dt } = c;
    this.spawnT -= dt;
    if (this.spawnT <= 0) { this.spawnT = 2.5; this.spawn(c); }
    if (!this.crabs.length) return this.seahorses(ctx, c);
    const L = this.L;
    L.resize(v.w, v.h);
    L.clear();
    for (const k of this.crabs) {
      // the koi comes close: it buries itself in the sand, and comes back out a while later
      const near = Math.hypot(c.player.x - k.x, c.player.y - k.y) < c.player.length * 0.6 + 22;
      if (near) k.hide = Math.max(0, k.hide - dt * 2.5); else k.hide = Math.min(1, k.hide + dt * 0.35);
      if (k.hide > 0.6 && !near) {
        if (k.pause > 0) k.pause -= dt;
        else {
          k.walk += dt;
          const sp = 9 * Math.sin(Math.min(1, k.walk) * Math.PI) + 3;
          k.x += Math.cos(k.dir) * sp * dt; k.y += Math.sin(k.dir) * sp * dt;   // sideways: dir is across its body
          if (k.walk > 1.2 + k.seed) { k.walk = 0; k.pause = 0.6 + Math.random() * 2.5; k.dir += (Math.random() < 0.5 ? Math.PI : 0) + (Math.random() - 0.5) * 0.6; }
        }
      }
      if (k.hide < 0.05) continue;
      const x = this.sx(v, k.x), y = this.sy(v, k.y), a = 255 * k.hide;
      const bx = -Math.sin(k.dir), by = Math.cos(k.dir);          // body axis (front)
      const lx = Math.cos(k.dir), ly = Math.sin(k.dir);           // across (it walks this way)
      const col = k.col, step = k.walk > 0 ? Math.sin(time * 22) : 0, s = 1.5 + k.seed * 0.6;
      const at = (u: number, w: number) => [x + bx * u + lx * w, y + by * u + ly * w];
      // legs: three a side, jointed, scuttling in turn
      for (let i = -1; i <= 1; i++) for (const side of [-1, 1]) {
        const o = (i * 1.25 + (side > 0 ? step : -step) * 0.45) * s;
        for (let t = 0; t <= 3; t++) {
          const w = side * (2.1 + t * 0.75) * s, u = o - (t > 1 ? (t - 1) * 0.5 * s : 0);
          const [px, py] = at(u, w);
          L.put(px, py, col[0] * 0.72, col[1] * 0.66, col[2] * 0.66, a);
        }
      }
      // shell: an oval, lit from the top-left, darker rim
      const R = Math.ceil(2.6 * s);
      for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
        const u = (i * bx + j * by) / (1.7 * s), w = (i * lx + j * ly) / (2.5 * s), q = u * u + w * w;
        if (q > 1) continue;
        const l = (q > 0.7 ? 0.7 : 1.06) - (i + j) * 0.025;
        L.put(x + i, y + j, col[0] * l, col[1] * l, col[2] * l, a);
      }
      // claws in front, and the eyes on their stalks
      for (const side of [-1, 1]) {
        for (const [cu, cw, l] of [[2.2, 1.5, 1.1], [2.8, 1.7, 1.18], [2.6, 2.2, 1.1], [3.2, 1.9, 0.6]] as const) {
          const [px, py] = at(cu * s, side * cw * s);
          L.put(px, py, Math.min(255, col[0] * l), col[1] * l, col[2] * l, a);
        }
        const [ex, ey] = at(1.55 * s, side * 0.75 * s);
        L.put(ex, ey, 28, 22, 22, a);
      }
    }
    this.crabs = this.crabs.filter(k => Math.abs(k.x - v.camX) < v.w && Math.abs(k.y - v.camY) < v.h);
    L.flush(ctx);
    this.seahorses(ctx, c);
  }

  /** seahorses among the corals: curled tails, bobbing gently in place (fixed spots in the reef) */
  private seahorses(ctx: CanvasRenderingContext2D, c: FaunaCtx) {
    const { v, time } = c;
    const C = 90, hw = v.w / 2 / v.ppu + 10, hh = v.h / 2 / v.ppu + 10;
    const c0 = Math.floor((v.camX - hw) / C), c1 = Math.floor((v.camX + hw) / C);
    const r0 = Math.floor((v.camY - hh) / C), r1 = Math.floor((v.camY + hh) / C);
    // an S-shaped body, snout to the right, tail curling under (rows of the sprite)
    const SH = ['..##.', '.###.', '..##.', '..#..', '.##..', '.#...', '.##..', '..##.', '..#..'];
    for (let hy = r0; hy <= r1; hy++) for (let hx = c0; hx <= c1; hx++) {
      if (hash2(hx, hy, 620) > 0.35) continue;
      const x0 = (hx + 0.2 + 0.6 * hash2(hx, hy, 621)) * C, y0 = (hy + 0.2 + 0.6 * hash2(hx, hy, 622)) * C;
      if (biomeAt(x0, y0, tmpW, true).reef < 0.6) continue;
      const seed = hash2(hx, hy, 623);
      const bob = Math.sin(time * 1.3 + seed * 20) * 1.5;
      const col: RGB = seed < 0.4 ? [250, 196, 70] : seed < 0.7 ? [250, 130, 80] : [236, 120, 170];
      const x = Math.round(this.sx(v, x0)), y = Math.round(this.sy(v, y0 + bob));
      for (let r = 0; r < SH.length; r++) for (let q = 0; q < 5; q++) {
        if (SH[r][q] !== '#') continue;
        const l = q > 2 ? 0.85 : 1.08;
        ctx.fillStyle = `rgb(${col[0] * l | 0},${col[1] * l | 0},${col[2] * l | 0})`;
        ctx.fillRect(x + q - 2, y + r - 4, 1, 1);
      }
      ctx.fillStyle = 'rgb(30,30,40)';
      ctx.fillRect(x + 1, y - 3, 1, 1);
    }
  }

  // ================================================================ in the water (after the koi)
  drawWater(ctx: CanvasRenderingContext2D, c: FaunaCtx) {
    const { v, time, dt } = c;
    const L = this.L;
    L.resize(v.w, v.h);
    L.clear();
    let any = false;
    // ---- turtles
    for (const t of this.turtles) {
      any = true;
      t.fade = Math.min(1, t.fade + dt * 0.5);
      t.t += dt;
      const dp = Math.hypot(c.player.x - t.x, c.player.y - t.y);
      // the koi lingers beside it: it stops paddling and rests with it
      if (dp < c.player.length * 0.5 + t.len + 18 && Math.abs(c.player.speed) < 12) t.rest = Math.min(1, t.rest + dt * 0.8);
      else t.rest = Math.max(0, t.rest - dt * 0.4);
      t.h += Math.sin(t.t * 0.13 + t.seed * 20) * 0.25 * dt;
      const sp = t.sp * (1 - t.rest);
      t.x += Math.cos(t.h) * sp * dt; t.y += Math.sin(t.h) * sp * dt;
      if (Math.random() < dt * 0.05 * (1 - t.rest)) c.surface.ripple(t.x + Math.cos(t.h) * t.len * 0.6, t.y + Math.sin(t.h) * t.len * 0.6, 4, 0.6, 1.2);
      this.turtle(L, v, t, time);
    }
    this.turtles = this.turtles.filter(t => Math.abs(t.x - v.camX) < v.w * 1.2 && Math.abs(t.y - v.camY) < v.h * 1.2);
    // ---- medaka shoals
    for (const s of this.shoals) {
      any = true;
      s.fade = Math.min(1, s.fade + dt * 0.6);
      s.t += dt;
      // the shoal wanders, and drifts away from big koi
      let ax = Math.cos(s.t * 0.21) * 12 - s.vx * 0.8, ay = Math.sin(s.t * 0.17) * 12 - s.vy * 0.8;
      for (const b of c.koi) {
        const dx = s.x - b.x, dy = s.y - b.y, d = Math.hypot(dx, dy);
        if (d < b.length + 50 && d > 0.1) { ax += dx / d * 60; ay += dy / d * 60; }
      }
      s.vx += ax * dt; s.vy += ay * dt;
      s.x += s.vx * dt; s.y += s.vy * dt;
      for (const f of s.fish) {
        let fx = (s.x - f.x) * 1.6 + s.vx * 0.9 - f.vx * 1.4 + Math.sin(time * 2 + f.ph) * 10;
        let fy = (s.y - f.y) * 1.6 + s.vy * 0.9 - f.vy * 1.4 + Math.cos(time * 1.7 + f.ph) * 10;
        for (const g of s.fish) {
          if (g === f) continue;
          const dx = f.x - g.x, dy = f.y - g.y, d2 = dx * dx + dy * dy;
          if (d2 < 9 && d2 > 0.001) { fx += dx / d2 * 30; fy += dy / d2 * 30; }
        }
        // a koi swims through: the little fish dart out of its way, then regroup
        for (const b of c.koi) {
          const R = b.length * 0.35 + 8;
          for (let i = 0; i < b.rx.length; i += 3) {
            const dx = f.x - b.rx[i], dy = f.y - b.ry[i], d = Math.hypot(dx, dy);
            if (d < R && d > 0.01) { const k = (1 - d / R) * 1400; fx += dx / d * k; fy += dy / d * k; }
          }
        }
        f.vx += fx * dt; f.vy += fy * dt;
        const sp = Math.hypot(f.vx, f.vy);
        if (sp > 70) { f.vx *= 70 / sp; f.vy *= 70 / sp; }
        f.x += f.vx * dt; f.y += f.vy * dt;
        const x = this.sx(v, f.x), y = this.sy(v, f.y), a = 255 * s.fade;
        const ux = f.vx / (sp || 1), uy = f.vy / (sp || 1);
        L.put(x + 2, y + 3, 20, 40, 44, 60 * s.fade);                                // shadow
        L.put(x + ux, y + uy, s.col[0] * 1.1, s.col[1] * 1.1, s.col[2] * 1.1, a);   // head
        L.put(x, y, s.col[0], s.col[1], s.col[2], a);
        L.put(x - ux, y - uy, s.col[0] * 0.85, s.col[1] * 0.85, s.col[2] * 0.85, a * 0.85);
        if (Math.sin(time * 14 + f.ph) > 0) L.put(x - ux * 2 - uy * 0.6, y - uy * 2 + ux * 0.6, s.col[0] * 0.8, s.col[1] * 0.8, s.col[2] * 0.8, a * 0.6); // tail flick
      }
    }
    this.shoals = this.shoals.filter(s => Math.abs(s.x - v.camX) < v.w * 1.3 && Math.abs(s.y - v.camY) < v.h * 1.3);
    if (any) L.flush(ctx);
  }

  /** a turtle seen from above: domed shell of scutes, head, paddling flippers, little tail */
  private turtle(L: PixelLayer, v: View, t: Turtle, time: number) {
    const cx = this.sx(v, t.x), cy = this.sy(v, t.y);
    const ca = Math.cos(t.h), sa = Math.sin(t.h);
    const a = t.len / 2, b = a * 0.78, A = 255 * t.fade;
    const swing = Math.sin(time * 3.2 * (1 - t.rest) + t.seed * 9) * 0.5 * (1 - t.rest);
    const R = Math.ceil(a * 1.6);
    // shadow first
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
      const u = (x * ca + y * sa) / a, w = (-x * sa + y * ca) / b;
      if (u * u + w * w < 1) L.put(cx + x + 3, cy + y + 4, 14, 34, 38, 70 * t.fade);
    }
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
      const u = (x * ca + y * sa) / a, w = (-x * sa + y * ca) / b;   // u along the heading
      const px = cx + x, py = cy + y;
      // flippers (front pair and back pair, paddling in turn)
      for (const [fu, side, ph] of [[0.45, 1, 1], [0.45, -1, -1], [-0.55, 1, -1], [-0.55, -1, 1]]) {
        const sw = swing * ph, fu2 = u - fu - sw * 0.35, fw = w - side * 1.05;
        if ((fu2 * fu2) / 0.09 + (fw * fw) / 0.05 < 1) { L.put(px, py, 112, 124, 78, A); }
      }
      const rr = u * u + w * w;
      if (rr < 1) {
        let col: RGB = [92, 100, 58], l = 1.05 - (u * ca - w * sa + u * sa + w * ca) * 0.06;
        if (rr > 0.72) col = [150, 138, 74];                                       // marginal scutes
        else {
          const row = (u + 1) * 2.2, f = row - Math.floor(row);
          if (f < 0.13 || Math.abs(Math.abs(w) - 0.36) < 0.07) l *= 0.66;          // scute seams
          if (Math.abs(w) < 0.12) l *= 1.08;                                        // keel
        }
        if (rr > 0.94) l *= 0.7;
        L.put(px, py, col[0] * l, col[1] * l, col[2] * l, A);
        continue;
      }
      // head, poking out in front, and a little tail
      const hu = u - 1.18, hw2 = w;
      if ((hu * hu) / 0.07 + (hw2 * hw2) / 0.08 < 1) {
        const eye = Math.abs(hu - 0.05) < 0.08 && Math.abs(Math.abs(hw2) - 0.14) < 0.08;
        L.put(px, py, eye ? 24 : 126, eye ? 24 : 136, eye ? 20 : 86, A);
      } else if (u < -1 && u > -1.28 && Math.abs(w) < 0.12 * (1.3 + u)) L.put(px, py, 112, 124, 78, A);
    }
  }

  // ================================================================ on the pads (after the lily pads)
  /** frogs: some pads have one; when the koi comes near, it leaps into the water with a plop */
  drawPads(ctx: CanvasRenderingContext2D, c: FaunaCtx) {
    const { v, env, dt } = c;
    const season = seasonal(env, [1, 1, 0.6, 0]);
    const px = this.sx(v, c.player.x), py = this.sy(v, c.player.y);
    const L = this.L;
    L.resize(v.w, v.h);
    L.clear();
    let any = false;
    for (const p of c.pads) {
      if (p.kind === 1 || p.r < 6 || hash2(p.id, 0, 630) > 0.18 * season) continue;
      const cx = p.x, cy = p.y;
      let f = this.frogs.get(p.id);
      if (!f) { f = { state: 0, t: 0, x: 0, y: 0, tx: 0, ty: 0, face: hash2(p.id, 1, 631) * TAU, back: 0 }; this.frogs.set(p.id, f); }
      f.t += dt;
      if (f.state === 0) {
        f.x = cx + Math.cos(f.face + 2) * p.r * 0.25; f.y = cy + Math.sin(f.face + 2) * p.r * 0.25;
        if (Math.hypot(px - f.x, py - f.y) < p.r + c.player.length * 0.4 + 16) {
          const a = Math.atan2(f.y - py, f.x - px);
          f.state = 1; f.t = 0; f.face = a;
          f.tx = f.x + Math.cos(a) * (p.r + 14); f.ty = f.y + Math.sin(a) * (p.r + 14);
        }
      } else if (f.state === 1 && f.t >= 0.45) {
        f.state = 2; f.t = 0; f.back = 30 + Math.random() * 50;
        // the plop: world position of the landing
        const wx = (f.tx - v.w / 2) / v.ppu + v.camX, wy = (f.ty - v.h / 2) / v.ppu + v.camY;
        c.surface.ripple(wx, wy, 7, 1, 1.4);
        c.surface.bubble(wx, wy, 3, 2);
        c.plop();
      } else if (f.state === 2 && f.t > f.back && Math.hypot(px - cx, py - cy) > p.r + 60) { f.state = 0; f.t = 0; f.face = Math.random() * TAU; }
      if (f.state === 2) continue;
      any = true;
      let x = f.x, y = f.y, s = 1;
      if (f.state === 1) {
        const u = f.t / 0.45;
        x = f.x + (f.tx - f.x) * u; y = f.y + (f.ty - f.y) * u;
        s = 1 + Math.sin(u * Math.PI) * 0.6;                       // bigger as it leaps up
        L.put(x + 3 * s, y + 4 * s, 14, 34, 30, 70);
      }
      this.frog(L, x, y, f.face, s, f.state === 1);
    }
    if (this.frogs.size > 400) this.frogs.clear();
    if (any) L.flush(ctx);
  }

  /** a frog from above: darker olive back with a pale stripe and spots, an outline, bulging eyes in front, folded hind legs */
  private frog(L: PixelLayer, x: number, y: number, face: number, s0: number, leaping: boolean) {
    const s = s0 * 1.3;
    const ca = Math.cos(face), sa = Math.sin(face), R = Math.ceil(6 * s);
    // a soft shadow on the pad
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const u = (i * ca + j * sa) / s, w = (-i * sa + j * ca) / s;
      if ((u * u) / 9 + (w * w) / 5 < 1) L.put(x + i + 1, y + j + 2, 16, 40, 24, 90);
    }
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const u = (i * ca + j * sa) / s, w = (-i * sa + j * ca) / s;     // u forward
      const q = (u * u) / 9 + (w * w) / 5;
      const legs = leaping ? (u < -1.5 && u > -5.5 && Math.abs(Math.abs(w) - 1.6) < 0.8) : ((u + 1.6) ** 2 / 3 + (Math.abs(w) - 2.3) ** 2 / 1.2 < 1);
      const eye = (u - 2.1) ** 2 + (Math.abs(w) - 1.25) ** 2 < 0.85;
      if (eye) { const hl = u > 2.25 && w < 0; L.put(x + i, y + j, hl ? 236 : 26, hl ? 230 : 30, hl ? 170 : 20, 255); continue; }
      if (q < 1) {
        let r = 78, g = 122, b = 46;
        if (Math.abs(w) < 0.45 && u < 2) { r = 186; g = 204; b = 96; }                    // pale stripe down the back
        else if (hash2(Math.round(u * 1.6), Math.round(w * 1.6), 632) > 0.78) { r = 44; g = 66; b = 28; } // spots
        const l = q > 0.72 ? 0.62 : 1.04 - (u * ca + w * sa) * 0.02;                     // outline
        L.put(x + i, y + j, r * l, g * l, b * l, 255);
      } else if (legs) L.put(x + i, y + j, 60, 96, 36, 255);
    }
  }
}
