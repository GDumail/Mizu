import { diag } from '../../core/diag';
import { hash2, TAU, type RGB } from '../../core/math';
import type { KoiBody } from '../koi/body';
import type { View } from '../koi/render';
import { biomeAt, type BiomeW } from './biomes';
import { seasonal } from './decor';
import { DeepLife, joinHeading, screenX, screenY, startPass, stepPass, type Pass } from './deeplife';
import type { Environment } from './environment';
import { PixelLayer, type Surface } from './surface';

const tmpW = {} as BiomeW;

interface Turtle { x: number; y: number; h: number; sp: number; len: number; seed: number; rest: number; t: number; fade: number }
interface Fish { x: number; y: number; vx: number; vy: number; ph: number }
interface Shoal { x: number; y: number; vx: number; vy: number; fish: Fish[]; col: RGB; t: number; fade: number }
interface Crab { x: number; y: number; dir: number; walk: number; pause: number; hide: number; seed: number; col: RGB }
/**
 * A frog (world positions): it sits on a lily pad, turns to face the next one, then hops onto it.
 * `home` is the pad it was found on (each such pad has one frog), `pad` the one it sits on now.
 */
interface Frog {
  home: number; pad: number;
  /** 0 sitting, 1 turning (to face its next pad, or just looking around), 2 hopping */
  state: 0 | 1 | 2; t: number;
  x: number; y: number;
  /** where on its pad it sits: an angle, a fifth of the way out from the middle */
  seat: number;
  face: number; faceTo: number;
  /** false: a look around, no hop after the turn */
  hop: boolean;
  /** the pad it hops to, where on it it lands, where it took off from, and the hop's length in seconds */
  to: number; toSeat: number; tx: number; ty: number; fx: number; fy: number; dur: number;
  /** seconds before it reacts again (it just landed), and before it fancies a move on its own */
  calm: number; idle: number;
}
/** a lily pad in the pond's coordinates, as drawn this frame */
interface PadW { id: number; x: number; y: number; r: number; kind: number; vis: number; a: number }
/** how far a frog can hop: from where it sits to the edge of the pad it lands on */
const FROG_REACH = 46;
/** world position and target */
interface Dragonfly { x: number; y: number; tx: number; ty: number; hover: number; h: number; col: RGB; ph: number }
/** world position; `dive` > 0: it stops over the water on its way and dives */
interface Kingfisher { x: number; y: number; vx: number; vy: number; state: number; t: number; dive: number; s: number }
/** world position; flies straight on, beats its wings in bouts, then glides */
interface Heron extends Pass { ph: number; amp: number; flap: boolean; next: number }
interface Jelly { x: number; y: number; r: number; ph: number; h: number; fade: number; col: RGB }

/** pond creatures that live around the koi (ambient, they never get in the way) */
export interface FaunaCtx {
  v: View; env: Environment; time: number; dt: number;
  player: KoiBody; koi: KoiBody[]; surface: Surface;
  /** the pads as drawn this frame: `vis` how much of it is there, `a` its opacity (lower while a koi is under it) */
  pads: { x: number; y: number; r: number; id: number; kind: number; vis?: number; a?: number }[];
  /** the koi that make frogs leap off their pads (the player's koi when not given) */
  scare?: KoiBody[];
  plop: () => void;
  /** koi around (x, y) within r scatter for a moment */
  startle: (x: number, y: number, r: number) => void;
  swish: () => void;
  /** draws every koi as it is on screen (to cut them out of a layer) */
  cutKoi: (c: CanvasRenderingContext2D) => void;
}

/**
 * Life around the koi:
 * - turtles paddling slowly near the surface (they stop and rest when the koi lingers beside them);
 * - frogs sitting on lily pads, hopping from pad to pad (they turn to face the next one first) when
 *   the koi comes close, or now and then on their own; with no pad in reach they stay put;
 * - shoals of tiny medaka, swimming as one and parting around the koi before regrouping;
 * - crabs scuttling sideways on beaches, reefs and in the mangrove, burying themselves when
 *   the koi comes near; seahorses bobbing among the corals.
 */
export class Fauna {
  private turtles: Turtle[] = [];
  private shoals: Shoal[] = [];
  private crabs: Crab[] = [];
  private frogs: Frog[] = [];
  /** home pads in view that could not have their frog (another frog sat on them): none pops up there */
  private frogless = new Set<number>();
  private L = new PixelLayer();
  private spawnT = 0;
  readonly deep = new DeepLife();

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
    this.deep.draw(ctx, v, c.player, dt);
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
    this.jellyfish(L, c, 1 - c.env.daylight);
    if (this.jellies.length) any = true;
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
  /**
   * Frogs: some pads have one. When a koi comes close (or swims under its pad, which turns
   * see-through), a frog picks a pad within reach that takes it further from the koi, turns to face
   * it, and hops onto it; it may hop on again if the koi follows. With no pad in reach it stays put
   * (fading with its pad if a koi is under it). Left alone, it now and then hops to a neighbouring pad
   * or turns to look around.
   */
  drawPads(ctx: CanvasRenderingContext2D, c: FaunaCtx) {
    const { v, env, dt } = c;
    const season = seasonal(env, [1, 1, 0.6, 0]);
    const scare = c.scare ?? [c.player];
    // the pads in view, in the pond's coordinates
    const pads = new Map<number, PadW>();
    for (const p of c.pads) {
      const vis = p.vis ?? 1;
      pads.set(p.id, { id: p.id, x: (p.x - v.w / 2) / v.ppu + v.camX, y: (p.y - v.h / 2) / v.ppu + v.camY, r: p.r / v.ppu, kind: p.kind, vis, a: p.a ?? vis });
    }
    const isHome = (p: PadW) => p.kind !== 1 && p.r >= 6 && hash2(p.id, 0, 630) <= 0.18 * season;
    const seatAt = (p: PadW, seat: number) => ({ x: p.x + Math.cos(seat) * p.r * 0.22, y: p.y + Math.sin(seat) * p.r * 0.22 });
    // a frog whose pad and home are both out of view is forgotten (it will be on its home pad again);
    // out of season, the frogs go (once sitting)
    this.frogs = this.frogs.filter(f => {
      if (f.state === 2) return true;
      const home = pads.get(f.home);
      if (home && !isHome(home)) return false;
      return !!home || pads.has(f.pad);
    });
    // the pads taken: sat on, or about to be landed on
    const taken = new Set<number>();
    for (const f of this.frogs) { taken.add(f.pad); if (f.state) taken.add(f.to); }
    const homes = new Set(this.frogs.map(f => f.home));
    for (const id of this.frogless) if (!pads.has(id)) this.frogless.delete(id);
    for (const p of pads.values()) {
      if (homes.has(p.id) || this.frogless.has(p.id) || !isHome(p) || p.vis < 0.8) continue;
      if (taken.has(p.id)) { this.frogless.add(p.id); continue; }
      const seat = hash2(p.id, 2, 633) * TAU, at = seatAt(p, seat), face = hash2(p.id, 1, 631) * TAU;
      this.frogs.push({ home: p.id, pad: p.id, state: 0, t: 0, x: at.x, y: at.y, seat, face, faceTo: face, hop: false,
        to: p.id, toSeat: 0, tx: at.x, ty: at.y, fx: at.x, fy: at.y, dur: 1, calm: 0, idle: 4 + hash2(p.id, 3, 634) * 20 });
      taken.add(p.id);
    }
    if (this.frogs.length > 80) this.frogs.splice(0, this.frogs.length - 80);

    const L = this.L;
    L.resize(v.w, v.h);
    L.clear();
    let any = false;
    for (const f of this.frogs) {
      f.t += dt; f.calm -= dt; f.idle -= dt;
      const p = pads.get(f.pad);
      if (f.state === 0 && p) {
        const at = seatAt(p, f.seat); f.x = at.x; f.y = at.y;
        // the nearest koi that frightens frogs
        let k: KoiBody | undefined, kd = Infinity;
        for (const q of scare) { const d = Math.hypot(q.x - f.x, q.y - f.y); if (d < kd) { kd = d; k = q; } }
        const near = !!k && kd < p.r + k.length * 0.4 + 16;
        if ((near || p.a < p.vis * 0.7) && f.calm <= 0) {
          // somewhere further from the koi, within reach; none: it stays where it is
          const to = this.nextPad(f, pads, taken, k);
          if (to) this.aim(f, to, taken);
        } else if (f.idle <= 0) {
          f.idle = 8 + Math.random() * 22;
          const to = Math.random() < 0.55 ? this.nextPad(f, pads, taken) : undefined;
          if (to) this.aim(f, to, taken);
          else { f.state = 1; f.t = 0; f.hop = false; f.faceTo = f.face + (Math.random() - 0.5) * 2.4; } // a look around
        }
      }
      if (f.state === 1) {
        // it turns on its pad at a frog's quick pace, and only springs once it faces its landing spot
        if (p) { const at = seatAt(p, f.seat); f.x = at.x; f.y = at.y; }
        const q = f.hop ? pads.get(f.to) : undefined;
        if (q) f.faceTo = Math.atan2(q.y - f.y, q.x - f.x);
        let d = f.faceTo - f.face; d = Math.atan2(Math.sin(d), Math.cos(d));
        const step = 10 * dt;
        f.face += Math.abs(d) <= step ? d : Math.sign(d) * step;
        if (Math.abs(d) <= step && f.t > 0.14) {
          if (!f.hop) f.state = 0;
          // its pad went out of reach meanwhile (a koi under it, or out of view): it thinks again
          else if (!q || q.vis < 0.8 || q.a < q.vis * 0.7) { f.state = 0; f.to = f.pad; f.calm = 0.2; }
          else {
            const at = seatAt(q, f.toSeat);
            f.state = 2; f.t = 0; f.fx = f.x; f.fy = f.y; f.tx = at.x; f.ty = at.y;
            f.dur = 0.3 + Math.hypot(at.x - f.x, at.y - f.y) / 220;
          }
        }
      }
      if (f.state === 2) {
        // the pad bobs: it aims at where its landing spot is now
        const q = pads.get(f.to);
        if (q) { const at = seatAt(q, f.toSeat); f.tx = at.x; f.ty = at.y; }
        const u = Math.min(1, f.t / f.dur);
        f.x = f.fx + (f.tx - f.fx) * u; f.y = f.fy + (f.ty - f.fy) * u;
        if (u >= 1) {
          f.state = 0; f.t = 0; f.pad = f.to; f.seat = f.toSeat;
          f.calm = 0.3 + Math.random() * 0.4;
          // the pad dips under its weight
          if (q) c.surface.ripple(q.x, q.y, q.r + 6, 0.35, 1.2);
        }
      }
      // drawn where it is: on its pad (as see-through as the pad, if a koi is under it), or in the air
      const sp = pads.get(f.pad);
      if (f.state !== 2 && !sp) continue;
      const x = this.sx(v, f.x), y = this.sy(v, f.y);
      if (x < -12 || y < -12 || x > v.w + 12 || y > v.h + 12) continue;
      const lift = f.state === 2 ? Math.sin(Math.min(1, f.t / f.dur) * Math.PI) : 0;
      this.frog(L, x, y, f.face, 1 + lift * 0.6, f.state === 2, f.state === 2 ? 1 : Math.min(1, sp!.a + 0.05), lift);
      any = true;
    }
    if (any) L.flush(ctx);
  }

  /**
   * The pad a frog hops to: free, there, nobody under it, within reach; frightened by a koi, only
   * one that takes it further from it (as far as it can); otherwise any, the nearer the likelier.
   */
  private nextPad(f: Frog, pads: Map<number, PadW>, taken: Set<number>, koi?: KoiBody): PadW | undefined {
    const kNow = koi ? Math.hypot(koi.x - f.x, koi.y - f.y) : 0;
    let best: PadW | undefined, bs = -Infinity;
    for (const q of pads.values()) {
      if (q.id === f.pad || taken.has(q.id) || q.kind === 1 || q.r < 6 || q.vis < 0.8 || q.a < q.vis * 0.7) continue;
      const d = Math.hypot(q.x - f.x, q.y - f.y);
      if (d - q.r > FROG_REACH) continue;
      let sc = Math.random() * 12 - d * 0.15;
      if (koi) {
        const dk = Math.hypot(q.x - koi.x, q.y - koi.y);
        if (dk <= kNow) continue;
        sc += dk;
      }
      if (sc > bs) { bs = sc; best = q; }
    }
    return best;
  }

  /** the frog has picked its next pad: it turns to face it (it lands on the side it comes from) */
  private aim(f: Frog, q: PadW, taken: Set<number>) {
    f.state = 1; f.t = 0; f.hop = true; f.to = q.id;
    f.faceTo = Math.atan2(q.y - f.y, q.x - f.x);
    f.toSeat = Math.atan2(f.y - q.y, f.x - q.x) + (Math.random() - 0.5) * 0.8;
    taken.add(q.id);
  }

  /**
   * A frog from above: darker olive back with a pale stripe and spots, an outline, bulging eyes in
   * front, folded hind legs (stretched out in a hop). `al`: how opaque; `lift`: how high in a hop
   * (0..1), its shadow left further behind on the water
   */
  private frog(L: PixelLayer, x: number, y: number, face: number, s0: number, leaping: boolean, al = 1, lift = 0) {
    const s = s0 * 1.3;
    const ca = Math.cos(face), sa = Math.sin(face), R = Math.ceil(6 * s);
    const A = 255 * al;
    // a soft shadow on the pad (on the water below, in a hop)
    const shx = Math.round(1 + lift * 5), shy = Math.round(2 + lift * 7), shA = 90 * al * (1 - lift * 0.4);
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const u = (i * ca + j * sa) / s, w = (-i * sa + j * ca) / s;
      if ((u * u) / 9 + (w * w) / 5 < 1) L.put(x + i + shx, y + j + shy, 16, 40, 24, shA);
    }
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const u = (i * ca + j * sa) / s, w = (-i * sa + j * ca) / s;     // u forward
      const q = (u * u) / 9 + (w * w) / 5;
      const legs = leaping ? (u < -1.5 && u > -5.5 && Math.abs(Math.abs(w) - 1.6) < 0.8) : ((u + 1.6) ** 2 / 3 + (Math.abs(w) - 2.3) ** 2 / 1.2 < 1);
      const eye = (u - 2.1) ** 2 + (Math.abs(w) - 1.25) ** 2 < 0.85;
      if (eye) { const hl = u > 2.25 && w < 0; L.put(x + i, y + j, hl ? 236 : 26, hl ? 230 : 30, hl ? 170 : 20, A); continue; }
      if (q < 1) {
        let r = 78, g = 122, b = 46;
        if (Math.abs(w) < 0.45 && u < 2) { r = 186; g = 204; b = 96; }                    // pale stripe down the back
        else if (hash2(Math.round(u * 1.6), Math.round(w * 1.6), 632) > 0.78) { r = 44; g = 66; b = 28; } // spots
        const l = q > 0.72 ? 0.62 : 1.04 - (u * ca + w * sa) * 0.02;                     // outline
        L.put(x + i, y + j, r * l, g * l, b * l, A);
      } else if (legs) L.put(x + i, y + j, 60, 96, 36, A);
    }
  }

  // ================================================================ in the air (after the pads)
  private flies: Dragonfly[] = [];
  private fliesSeen = false;
  private bird: Kingfisher | null = null;
  private birdT = 25;
  private heron: Heron | null = null;
  private heronT = 90;
  private heronCv = new Map<number, HTMLCanvasElement>();
  private heronZ = 0;

  /** dragonflies, a kingfisher now and then, and the rare heron's shadow gliding over */
  drawSky(ctx: CanvasRenderingContext2D, c: FaunaCtx) {
    const { v, env, time, dt } = c;
    const day = env.daylight, warm = seasonal(env, [0.8, 1, 0.35, 0]);
    const here = biomeAt(v.camX, v.camY, tmpW);
    const lush = here.lotus + here.victoria + here.garden + here.mangrove + here.sakura + here.temple + here.zen * 0.5 + here.bamboo;
    const L = this.L;
    L.resize(v.w, v.h);
    L.clear();
    let any = false;
    // ---- dragonflies: dart, hover, dart again; sometimes come to look at the koi. They live in the
    // pond (world positions), not on the screen: hovering, they stay put while the koi swims on, and a
    // dragonfly left behind is replaced by one flying in from outside the view
    const want = Math.round(Math.max(0, day - 0.35) * warm * Math.min(1, lush) * 5 * (1 - env.weather.rain));
    const hw = v.w / 2 / v.ppu, hh = v.h / 2 / v.ppu;
    const inView = () => ({ x: v.camX + (Math.random() - 0.5) * hw * 1.8, y: v.camY + (Math.random() - 0.5) * hh * 1.8 });
    this.flies = this.flies.filter(f => Math.abs(f.x - v.camX) < hw + 40 && Math.abs(f.y - v.camY) < hh + 40);
    while (this.flies.length < want) {
      // those there when the game opens are already in view; the others fly in from just outside it
      const t = inView(), s = Math.random() < 0.5 ? -1 : 1;
      const p = !this.fliesSeen ? t : Math.random() < hw / (hw + hh)
        ? { x: t.x, y: v.camY + s * (hh + 12) } : { x: v.camX + s * (hw + 12), y: t.y };
      const cols: RGB[] = [[70, 150, 230], [214, 74, 54], [90, 190, 120], [120, 110, 220]];
      this.flies.push({ ...p, tx: t.x, ty: t.y, hover: 0, h: Math.atan2(t.y - p.y, t.x - p.x), col: cols[Math.floor(Math.random() * cols.length)], ph: Math.random() * TAU });
    }
    this.fliesSeen = true;
    if (this.flies.length > want) this.flies.length = want;
    const kx = c.player.x + Math.cos(c.player.heading) * c.player.length * 0.4, ky = c.player.y + Math.sin(c.player.heading) * c.player.length * 0.4;
    for (const f of this.flies) {
      any = true;
      const dx = f.tx - f.x, dy = f.ty - f.y, d = Math.hypot(dx, dy);
      if (d > 1.5) {
        const sp = Math.min(d * 6, 140);
        f.x += dx / d * sp * dt; f.y += dy / d * sp * dt;
        f.h = Math.atan2(dy, dx);
      } else {
        f.hover -= dt;
        f.x += Math.sin(time * 9 + f.ph) * 4 * dt; f.y += Math.cos(time * 7 + f.ph) * 4 * dt;
        if (f.hover <= 0) {
          const curious = Math.random() < 0.3, t = inView();
          f.tx = curious ? kx + (Math.random() - 0.5) * 20 : t.x;
          f.ty = curious ? ky + (Math.random() - 0.5) * 20 : t.y;
          f.hover = 0.8 + Math.random() * 2.2;
        }
      }
      this.dragonfly(L, this.sx(v, f.x), this.sy(v, f.y), f, time);
    }
    // ---- the kingfisher: flashes across, sometimes stops, hovers and dives (in the pond's
    // coordinates too, so it hovers over one spot of water and dives into it)
    this.birdT -= dt;
    if (!this.bird && this.birdT <= 0) {
      this.birdT = 35 + Math.random() * 60;
      if (day > 0.4 && env.weather.rain < 0.3 && lush > 0.4) {
        const left = Math.random() < 0.5, y0 = v.camY + hh * (Math.random() * 1.4 - 0.7);
        this.bird = { x: v.camX + (left ? -1 : 1) * (hw + 12), y: y0, vx: left ? 1 : -1, vy: (Math.random() - 0.5) * 0.3, state: 0, t: 0, dive: Math.random() < 0.55 ? 1 : -1, s: 1 };
      }
    }
    const b = this.bird;
    if (b) {
      any = true;
      b.t += dt;
      const out = Math.abs(b.x - v.camX) > hw + 20 || Math.abs(b.y - v.camY) > hh + 20;
      if (b.state === 0) {                                   // flying across
        b.x += b.vx * 230 * dt; b.y += b.vy * 230 * dt;
        // it dives somewhere in the middle part of the view
        if (b.dive > 0 && Math.abs(b.x - v.camX) < hw * 0.4 && Math.random() < dt * 4) { b.state = 1; b.t = 0; }
        if (out && b.t > 1) this.bird = null;
      } else if (b.state === 1) {                            // hovering, aiming
        b.x += Math.sin(time * 20) * 0.3;
        if (b.t > 0.7) { b.state = 2; b.t = 0; }
      } else if (b.state === 2) {                            // diving: it shrinks down to the water
        b.s = Math.max(0.35, 1 - b.t * 2.2);
        if (b.t > 0.3) {
          b.state = 3; b.t = 0;
          c.surface.ripple(b.x, b.y, 10, 1.2, 1.6); c.surface.ripple(b.x, b.y, 5, 1, 1.1);
          c.surface.bubble(b.x, b.y, 6, 4);
          c.plop();
        }
      } else if (b.state === 3) {                            // under for a blink, then off again
        b.s = 0;
        if (b.t > 0.45) { b.state = 4; b.t = 0; b.vy = -0.4; }
      } else {
        b.s = Math.min(1, b.t * 2.5);
        b.x += b.vx * 200 * dt; b.y += b.vy * 200 * dt;
        if (out) this.bird = null;
      }
      if (this.bird && b.s > 0) this.kingfisher(L, this.sx(v, b.x), this.sy(v, b.y), b, time);
    }
    if (any) L.flush(ctx);
    // ---- the heron: a long slow shadow gliding over; the koi below scatter
    const z = 1 / (v.zoom || 1);                 // as big on screen whatever the koi's size
    this.heronT -= dt;
    if (!this.heron && this.heronT <= 0) {
      this.heronT = 120 + Math.random() * 140;
      if (day > 0.4 && env.weather.rain < 0.4) {
        this.heron = { ...startPass(v, c.player, joinHeading(c.player, 0.7), 55 * z, 45 * z), ph: 0, amp: 1, flap: true, next: 1.5 + Math.random() * 2 };
        c.swish();
      }
    }
    const h = this.heron;
    if (h) {
      // bouts of slow wingbeats, then long glides on still wings
      h.next -= dt;
      if (h.next <= 0) { h.flap = !h.flap; h.next = h.flap ? 1.5 + Math.random() * 2.5 : 2 + Math.random() * 3; }
      h.amp += ((h.flap ? 1 : 0) - h.amp) * Math.min(1, dt * 2.5);
      // a beat is always finished: the wings settle level, not frozen mid-stroke
      if (h.flap || h.amp > 0.05 || Math.sin(h.ph) > 0.2) h.ph += dt * TAU * 1.5;
      // wing elevation: down-stroke to up-stroke (seen from below, the span shortens as the wings rise or fall)
      const lift = h.amp * (Math.sin(h.ph) * 50 + 10);
      const cv = this.heronShadow(Math.round(lift / 4) * 4, Math.round(z * 4) / 4);
      const sx = screenX(v, h.x), sy = screenY(v, h.y);
      ctx.save();
      ctx.translate(Math.round(sx), Math.round(sy));
      ctx.rotate(h.h);
      ctx.globalAlpha = 0.34 * day;
      ctx.drawImage(cv, -cv.width / 2, -cv.height / 2);
      ctx.restore();
      ctx.globalAlpha = 1;
      c.startle(h.x, h.y, 46 * z);
      if (!stepPass(h, v, c.player, (50 + h.amp * 10) * z, 0.3, dt)) this.heron = null;
    }
  }

  /** a dragonfly at (x, y) on screen */
  private dragonfly(L: PixelLayer, x: number, y: number, f: Dragonfly, time: number) {
    const ca = Math.cos(f.h), sa = Math.sin(f.h);
    const c = f.col;
    // shadow on the water
    for (let i = -3; i <= 3; i++) L.put(x + ca * i + 5, y + sa * i + 7, 14, 34, 38, 55);
    // wings: two pairs, beating (a light flicker), crossing the body
    const beat = Math.sin(time * 60 + f.ph) > 0 ? 1 : 0.6;
    for (const [off, len] of [[1.2, 4], [-0.4, 3.6]] as const) for (const side of [-1, 1]) {
      for (let t = 1; t <= len; t++) {
        const bx = x + ca * off - sa * side * t, by = y + sa * off + ca * side * t;
        L.put(bx, by, 220, 236, 250, 120 * beat);
      }
    }
    // a long slender body, a darker head
    for (let i = -4; i <= 3; i++) {
      const l = i > 2 ? 0.55 : i < -2 ? 0.8 : 1;
      L.put(x + ca * i, y + sa * i, c[0] * l, c[1] * l, c[2] * l, 255);
    }
  }

  /** the kingfisher at (x, y) on screen */
  private kingfisher(L: PixelLayer, x: number, y: number, b: Kingfisher, time: number) {
    const h = Math.atan2(b.vy, b.vx), ca = Math.cos(h), sa = Math.sin(h), s = b.s;
    const flap = b.state === 1 ? Math.sin(time * 50) : Math.sin(time * 26);
    const put = (u: number, w: number, r: number, g: number, bl: number, a = 255) => L.put(x + (ca * u - sa * w) * s, y + (sa * u + ca * w) * s, r, g, bl, a);
    if (b.state !== 2) for (let u = -3; u <= 3; u++) put(u + 6, 8, 14, 34, 38, 50);           // shadow
    // wings: dark blue, beating
    for (let t = 1; t <= 5; t++) for (const side of [-1, 1]) put(-0.5 + flap * 0.8, side * t, 30, 70, 150, 255);
    // body: brilliant cobalt back with a turquoise stripe, an orange cheek, a long dark beak
    for (let u = -3; u <= 2; u++) for (let w = -1; w <= 1; w++) {
      const stripe = w === 0 && u > -3;
      put(u, w, stripe ? 80 : 30, stripe ? 210 : 130, stripe ? 230 : 220);
    }
    put(3, 0, 40, 120, 210); put(3, 1, 230, 130, 60); put(3, -1, 230, 130, 60);
    put(4, 0, 30, 30, 34); put(5, 0, 30, 30, 34);
  }

  /** the heron's shadow seen from below at a wing elevation (degrees): broad wings, neck folded, legs trailing.
   *  Raised or lowered, the wings are foreshortened (shorter span) and their tips sweep back */
  private heronShadow(deg: number, z: number): HTMLCanvasElement {
    if (z !== this.heronZ) { this.heronZ = z; this.heronCv.clear(); diag.load('cache', 'clear', { name: 'heron', z }); }
    let cv = this.heronCv.get(deg);
    if (cv) return cv;
    const W = Math.ceil(90 * z), H = W;
    cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const c = cv.getContext('2d')!;
    const img = c.createImageData(W, H);
    const el = deg * Math.PI / 180, fold = Math.abs(Math.sin(el));
    const span = 40 * Math.cos(el) + 3, sweep = 0.06 + fold * 0.3;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const u = (x - W / 2) / z, w = (y - H / 2) / z;        // u forward
      const aw = Math.abs(w);
      const body = (u / 16) ** 2 + (w / 5) ** 2 < 1;
      const neck = u > 10 && u < 24 && Math.abs(w - Math.sin((u - 10) / 4) * 1.5) < 2.2;
      const head = (u - 25) ** 2 + (w - 1) ** 2 < 6 || (u > 26 && u < 34 && Math.abs(w - 1) < 0.8);
      const legs = u < -14 && u > -32 && Math.abs(aw - 1.6) < 0.9;
      // broad, rounded heron wings: a deep chord most of the way out, fingered tips
      const k = aw / span, chord = 17 * Math.sqrt(Math.max(0, 1 - k ** 4)) + 2;
      const back = aw * sweep + k * k * fold * 6;  // tips swept back on the stroke
      const le = 7 - back - (k > 0.35 && k < 0.6 ? 1 : 0);  // the wrist juts forward a little
      const wing = aw < span && u < le && u > le - chord
        && !(k > 0.78 && ((Math.floor(u + back + 40) % 4) === 0));    // ragged primaries
      if (body || neck || head || legs || wing) {
        const i = (y * W + x) * 4;
        img.data[i] = 10; img.data[i + 1] = 22; img.data[i + 2] = 28; img.data[i + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
    this.heronCv.set(deg, cv);
    return cv;
  }

  // ================================================================ jellyfish (deep lake, by night)
  private jellies: Jelly[] = [];

  private jellyfish(L: PixelLayer, c: FaunaCtx, night: number) {
    const { v, time, dt } = c;
    if (night > 0.45 && this.jellies.length < 4 && Math.random() < dt * 0.6) {
      const p = this.edgeSpot(v, w => w.deep, true);
      if (p) this.jellies.push({ x: p.x, y: p.y, r: 4 + Math.random() * 4, ph: Math.random() * TAU, h: Math.random() * TAU, fade: 0, col: Math.random() < 0.5 ? [255, 190, 230] : [190, 220, 255] });
    }
    for (const j of this.jellies) {
      j.fade = Math.max(0, Math.min(1, j.fade + dt * (night > 0.35 ? 0.4 : -0.4)));
      const pulse = Math.max(0, Math.sin(time * 1.6 + j.ph));
      j.h += Math.sin(time * 0.2 + j.ph) * 0.2 * dt;
      j.x += Math.cos(j.h) * (2 + pulse * 9) * dt; j.y += Math.sin(j.h) * (2 + pulse * 9) * dt;
      const x = this.sx(v, j.x), y = this.sy(v, j.y), R = j.r * (1 - pulse * 0.18), A = 150 * j.fade;
      const bx = -Math.cos(j.h), by = -Math.sin(j.h);
      // trailing tentacles, waving
      for (let k = 0; k < 6; k++) {
        const off = (k - 2.5) * R * 0.3;
        for (let t = 1; t < 14 + j.r; t++) {
          const wv = Math.sin(time * 2.2 + t * 0.5 + k) * 1.2;
          L.put(x + bx * (R * 0.5 + t) - by * (off + wv), y + by * (R * 0.5 + t) + bx * (off + wv), j.col[0], j.col[1], j.col[2], A * 0.45 * (1 - t / (14 + j.r)));
        }
      }
      // the bell: a translucent dome, rim brighter, four pale loops inside
      for (let yy = -Math.ceil(R); yy <= Math.ceil(R); yy++) for (let xx = -Math.ceil(R); xx <= Math.ceil(R); xx++) {
        const d = Math.hypot(xx, yy);
        if (d > R) continue;
        const a = Math.atan2(yy, xx);
        const loop = d > R * 0.25 && d < R * 0.6 && Math.abs(Math.sin(a * 2 + j.ph)) > 0.75;
        const l = d > R - 1 ? 1.15 : loop ? 1.1 : 0.85;
        L.put(x + xx, y + yy, j.col[0] * l, j.col[1] * l, j.col[2] * l, A * (d > R - 1 ? 1 : loop ? 0.9 : 0.5));
      }
    }
    this.jellies = this.jellies.filter(j => (j.fade > 0 || night > 0.35) && Math.abs(j.x - v.camX) < v.w * 1.5 && Math.abs(j.y - v.camY) < v.h * 1.5);
  }

  /** soft glows of the night creatures (after the night tint) */
  drawGlow(ctx: CanvasRenderingContext2D, c: FaunaCtx) {
    const { v, time } = c;
    this.deep.drawGlow(ctx, v, 1 - c.env.daylight, c.cutKoi);
    if (!this.jellies.length) return;
    ctx.globalCompositeOperation = 'lighter';
    for (const j of this.jellies) {
      const a = 0.18 * j.fade * (0.7 + 0.3 * Math.sin(time * 1.6 + j.ph));
      const g = ctx.createRadialGradient(this.sx(v, j.x), this.sy(v, j.y), 0, this.sx(v, j.x), this.sy(v, j.y), j.r * 3);
      g.addColorStop(0, `rgba(${j.col[0]},${j.col[1]},${j.col[2]},${a.toFixed(3)})`);
      g.addColorStop(1, `rgba(${j.col[0]},${j.col[1]},${j.col[2]},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(this.sx(v, j.x) - j.r * 3, this.sy(v, j.y) - j.r * 3, j.r * 6, j.r * 6);
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}
