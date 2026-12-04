import { clamp, damp, hash2, TAU, vnoise, type RGB } from '../../core/math';
import type { KoiBody } from '../koi/body';
import type { View } from '../koi/render';
import { biomeAt, type BiomeW } from './biomes';

// ---------------------------------------------------------------- crossing the view

/** something crossing the pond under (or over) the koi: it only ever moves the way it points (`h`), and
 *  passes beside the middle of the view, by (ox, oy). `turn`: how fast it is turning (rad/s) */
export interface Pass { x: number; y: number; h: number; sp: number; turn: number; ox: number; oy: number }

/** on-screen position, from the camera's exact place (the view's own is rounded to whole pixels, which would make
 *  something gliding along with the camera tremble) */
export const screenX = (v: View, x: number) => (x - v.camX - (v.subX ?? 0)) * v.ppu + v.w / 2;
export const screenY = (v: View, y: number) => (y - v.camY - (v.subY ?? 0)) * v.ppu + v.h / 2;

/** keeps gaining on the koi when both go the same way, and never dawdles while the koi swims across */
const cruise = (h: number, player: KoiBody, base: number) => Math.max(base + player.speed * 0.5, player.speed * Math.cos(player.heading - h) + base);

/** starts just out of sight, placed so that its path and the koi's meet */
export function startPass(v: View, player: KoiBody, h: number, base: number, half: number, off = 0): Pass {
  const sp = cruise(h, player, base), ox = -Math.sin(h) * off, oy = Math.cos(h) * off;
  let rx = Math.cos(h) * sp - Math.cos(player.heading) * player.speed, ry = Math.sin(h) * sp - Math.sin(player.heading) * player.speed;
  const n = Math.hypot(rx, ry) || 1;
  rx /= n; ry /= n;
  const d = Math.min((v.w / 2 + half + Math.abs(ox)) / Math.max(Math.abs(rx), 1e-3), (v.h / 2 + half + Math.abs(oy)) / Math.max(Math.abs(ry), 1e-3)) + 8;
  return { x: v.camX + ox - rx * d, y: v.camY + oy - ry * d, h, sp, turn: 0, ox, oy };
}

/** swims on, curving gently (at most `agile` rad/s) toward where the koi is heading. False once it has gone by */
export function stepPass(p: Pass, v: View, player: KoiBody, base: number, half: number, agile: number, dt: number): boolean {
  const x = p.x - v.camX, y = p.y - v.camY;
  const rx = Math.cos(p.h) * p.sp - Math.cos(player.heading) * player.speed, ry = Math.sin(p.h) * p.sp - Math.sin(player.heading) * player.speed;
  const dx = x - p.ox, dy = y - p.oy, eta = -(dx * rx + dy * ry) / Math.max(1, rx * rx + ry * ry);
  let want = 0;
  if (eta > 0.6) {
    const miss = -Math.sin(p.h) * (dx + rx * eta) + Math.cos(p.h) * (dy + ry * eta);
    want = clamp(-miss / (eta * p.sp), -agile, agile);
  }
  p.turn = damp(p.turn, want, 1.2, dt);
  p.h += p.turn * dt;
  p.sp = damp(p.sp, cruise(p.h, player, base), 0.8, dt);
  p.x += Math.cos(p.h) * p.sp * dt;
  p.y += Math.sin(p.h) * p.sp * dt;
  const out = Math.abs(x) > v.w / 2 + half + 10 || Math.abs(y) > v.h / 2 + half + 10;
  return !(out && eta <= 0) && Math.hypot(x, y) < (v.w + v.h + half) * 1.6;
}

/** comes from behind a swimming koi and overtakes it */
export const joinHeading = (player: KoiBody, spread: number) =>
  player.speed > 12 ? player.heading + (Math.random() - 0.5) * spread : Math.random() * TAU;

// ---------------------------------------------------------------- textures

type Px = (u: number, w: number, o: number[]) => boolean;   // o: r, g, b, glow (0-1)

/** (part of) a creature seen from above, nose toward +x, painted a few rows per frame (no hitch when it appears).
 *  Its top-left corner is at (x, y) from the creature's centre */
class Skin {
  cv = document.createElement('canvas');
  glow: HTMLCanvasElement | null = null;
  private img: ImageData; private lit: ImageData | null;
  private row = 0;
  constructor(readonly x: number, readonly y: number, readonly w: number, readonly h: number, private paint: Px, glow = false) {
    this.img = new ImageData(w, h);
    this.lit = glow ? new ImageData(w, h) : null;
  }
  build(rows: number): boolean {
    if (this.row >= this.h) return true;
    const o = [0, 0, 0, 0];
    for (const end = Math.min(this.h, this.row + rows); this.row < end; this.row++) for (let x = 0; x < this.w; x++) {
      o[3] = 0;
      if (!this.paint(x + 0.5 + this.x, this.row + 0.5 + this.y, o)) continue;
      const i = (this.row * this.w + x) * 4;
      for (const d of [this.img.data, o[3] > 0 ? this.lit?.data : null]) if (d) { d[i] = o[0]; d[i + 1] = o[1]; d[i + 2] = o[2]; d[i + 3] = 255; }
      if (this.lit && o[3] > 0) this.lit.data[i + 3] = o[3] * 255;
    }
    if (this.row < this.h) return false;
    const put = (c: HTMLCanvasElement, im: ImageData) => { c.width = this.w; c.height = this.h; c.getContext('2d')!.putImageData(im, 0, 0); return c; };
    put(this.cv, this.img);
    if (this.lit) this.glow = put(document.createElement('canvas'), this.lit);
    return true;
  }
}

/** [back, pattern] colours of the rays */
const RAYS: [RGB, RGB][] = [
  [[52, 74, 112], [196, 222, 236]], [[92, 74, 66], [232, 204, 150]], [[72, 100, 112], [150, 222, 212]],
  [[104, 92, 116], [232, 190, 214]], [[78, 94, 74], [214, 222, 150]], [[78, 84, 112], [232, 232, 226]],
];
const LIGHTS: RGB[] = [[120, 240, 255], [170, 150, 255], [130, 255, 190], [255, 170, 225]];

/** a ray of half-span R: one of three outlines, one of five patterns (mirrored), sometimes luminous */
function raySkin(R: number, seed: number, lit: boolean): Skin {
  const r = (k: number) => hash2(seed, k, 811);
  const shape = Math.floor(r(1) * 3), kind = Math.floor(r(2) * 5), [back, pat] = RAYS[Math.floor(r(3) * RAYS.length)];
  const mark = lit ? LIGHTS[Math.floor(r(4) * LIGHTS.length)] : pat;
  const cell = 0.15 + r(5) * 0.1, freq = 9 + r(6) * 8;
  const W = Math.ceil(R * 2.45), H = R * 2 + 4;
  return new Skin(Math.round(R * 0.65) - W, -H / 2, W, H, (px, py, o) => {
    const u = px / R, t = Math.abs(py) / R;
    let lead: number, trail: number;
    if (shape === 0) { lead = 0.42 - 0.55 * t ** 1.6; trail = -0.5 + 0.37 * t ** 0.7; }              // manta
    else if (shape === 1) { lead = 0.5 - 0.72 * t ** 1.15; trail = -0.46 + 0.24 * t ** 1.4; }         // eagle ray
    else { const k = Math.sqrt(Math.max(0, 1 - (t / 0.86) ** 2)); lead = 0.55 * k ** 0.8; trail = -0.6 * k ** 0.8; } // stingray
    const body = t < 1 && u < lead && u > trail;
    const horn = shape === 0 && u >= lead && u < 0.57 && t > 0.09 && t < 0.17;
    const tail = u <= trail && u > -1.75 && t < 0.042;
    if (!body && !horn && !tail) return false;
    let l = 1.12 - t * 0.32 + (t < 0.16 ? 0.1 : 0);
    if (body && Math.min(lead - u, u - trail) < 1.6 / R) l *= 0.62;                                    // outline
    let m = 0;
    if (body && Math.min(lead - u, u - trail) > 0.05) {
      if (kind < 2) {                                                                                  // spots, or rings
        const a = Math.floor(u / cell), b = Math.floor(t / cell);
        const d = Math.hypot(u - (a + 0.3 + 0.4 * hash2(a, b, seed)) * cell, t - (b + 0.3 + 0.4 * hash2(a, b, seed + 1)) * cell) / cell;
        const s = 0.18 + 0.2 * hash2(a, b, seed + 2);
        m = kind === 0 ? (d < s ? 1 : 0) : d < s + 0.1 && d > s - 0.08 ? 1 : 0;
      } else if (kind === 2) m = Math.sin((u + t * 0.9) * freq * 1.6) > 0.55 ? 1 : 0;                  // chevrons
      else if (kind === 3) m = Math.abs(vnoise(u * 5 + 40, t * 5 + 40, seed) - 0.5) < 0.06 ? 1 : 0;    // marbling
      else m = Math.hypot((u + t * 0.5 - 0.22) * 2.6, t - 0.42) < 0.24 || t < 0.045 - u * u * 0.4 ? 1 : 0; // a slash on each wing
    }
    const eye = body && Math.hypot(u - (shape === 2 ? 0.28 : 0.3), t - 0.13) < 0.035 + 0.4 / R;
    const c = m ? mark : back;
    if (eye) { o[0] = 14; o[1] = 18; o[2] = 24; return true; }
    o[0] = c[0] * l; o[1] = c[1] * l; o[2] = c[2] * l;
    if (lit && m) o[3] = 0.6;
    return true;
  }, lit);
}

const HULL: [number, number][] = [[-0.5, 0.012], [-0.42, 0.013], [-0.36, 0.024], [-0.24, 0.052], [-0.08, 0.084], [0.1, 0.1], [0.24, 0.097], [0.36, 0.078], [0.45, 0.045], [0.49, 0.018], [0.5, 0]];
/** half width of the whale's body along its length (both in body lengths) */
function hull(u: number): number {
  for (let i = 1; i < HULL.length; i++) if (u <= HULL[i][0]) {
    const [a, x] = HULL[i - 1], [b, y] = HULL[i], k = (u - a) / (b - a);
    return x + (y - x) * k * (i < HULL.length - 1 ? 1 : k);
  }
  return 0;
}
const WHALES: RGB[] = [[78, 104, 132], [70, 88, 104], [92, 112, 128]];
/** half span of the whale with its flippers out, in body lengths */
const WHALE_SPAN = 0.24;

/** the whale's body, and one of its flippers (drawn apart: they move on their own) */
function whaleSkins(len: number, seed: number): Skin[] {
  const base = WHALES[Math.floor(hash2(seed, 1, 821) * WHALES.length)];
  const paint = (part: 'body' | 'fin'): Px => (px, py, o) => {
    const u = px / len, t = Math.abs(py) / len, edge = 1.6 / len;
    const hw = hull(u), body = part === 'body' && t < hw && u > -0.463;
    // flukes: swept back, with a notch between them
    const ft = t / 0.13, fl = -0.405 - 0.075 * ft ** 1.2, fb = -0.465 - 0.02 * ft - 0.014 * Math.sin(Math.PI * ft);
    const fluke = part === 'body' && ft < 1 && u < fl && u > fb;
    // long flippers trailing from behind the head
    const s = (t - 0.075) / (WHALE_SPAN - 0.075), fc = 0.2 - 0.17 * Math.max(0, s) ** 1.15, ch = 0.036 * Math.sqrt(Math.max(0, 1 - s ** 3)) + 0.002;
    const fin = part === 'fin' && s > -0.2 && s < 1 && Math.abs(u - fc) < ch;
    if (!body && !fluke && !fin) return false;
    const n = vnoise(px * 0.09, py * 0.09, seed);
    let l: number;
    if (body) {
      const k = t / Math.max(hw, 1e-4);
      l = 1.2 - 0.42 * k * k + (n - 0.5) * 0.16;
      if (t < 0.004 && u < 0.3) l += 0.12;                                                             // ridge of the back
      if (u > 0.2 && Math.abs(t - hw * 0.72) < 0.0035) l *= 0.72;                                      // jaw line
      if (Math.abs(u - 0.31) < 0.013 && Math.abs(t - 0.008) < 0.004) l *= 0.4;                         // blowholes
      if (u > -0.2 && u < -0.13 && t < (u + 0.2) * 0.12) l *= 0.6;                                     // small dorsal fin
      if (u > 0.34 && hash2(Math.floor(px / 4), Math.floor(Math.abs(py) / 4), seed) > 0.86) l *= 1.28; // bumps on the head
      if (hash2(Math.floor(px / 2), Math.floor(py / 2), seed + 3) > 0.992) l *= 1.5;                   // barnacles
      if (hw - t < edge) l *= 0.66;
    } else {
      l = fin ? 1.12 + s * 0.3 : 0.98;
      if (fin ? ch - Math.abs(u - fc) < edge : Math.min(fl - u, u - fb) < edge) l *= 0.7;
    }
    l = Math.round(l * 14) / 14;                                                                        // flat pixel-art tones
    o[0] = base[0] * l; o[1] = base[1] * l; o[2] = base[2] * l;
    return true;
  };
  const H = Math.ceil(len * 0.14) * 2, x = Math.floor(len * -0.02), y = Math.floor(len * 0.04);
  return [
    new Skin(-Math.ceil(len / 2), -H / 2, Math.ceil(len / 2) * 2, H, paint('body')),
    new Skin(x, y, Math.ceil(len * 0.28), Math.ceil(len * 0.21), paint('fin')),
  ];
}

// ---------------------------------------------------------------- the visitors

interface Visitor { whale: boolean; len: number; half: number; base: number; skins: Skin[]; pass: Pass | null; h: number; off: number; ph: number; bend: number; fade: number; met: boolean }

const tmpW = {} as BiomeW;
const deepness = (x: number, y: number) => { const w = biomeAt(x, y, tmpW, true); return w.deep + w.kelp + w.crystal; };

/** half the width and height a whale of length 1 takes up, pointing along h (nose, flukes, flippers) */
function whaleBox(h: number): [number, number] {
  const c = Math.abs(Math.cos(h)), s = Math.abs(Math.sin(h));
  const ext = (a: number, b: number) => Math.max(a * 0.5, a * 0.49 + b * 0.13, a * 0.06 + b * WHALE_SPAN);
  return [ext(c, s), ext(s, c)];
}

/** lighter (>0) or darker (<0) veil for a slope of the body */
const veil = (l: number) => (l > 0 ? `rgba(190,225,240,${(l * 0.8).toFixed(3)})` : `rgba(4,16,26,${(-l).toFixed(3)})`);

/**
 * Rare visitors of the deep waters, passing near or under the koi from any direction: rays (each with its own
 * pattern, some faintly luminous) and, rarer still, a whale: immense, yet never longer than the view.
 *
 * Their skin is cut into thin slices laid along a moving body every frame, so every beat is continuous.
 */
export class DeepLife {
  private who: Visitor | null = null;
  /** seconds of deep water before the next visitor */
  private next = 40 + Math.random() * 60;
  /** time before the waters are looked at again */
  private look = 0;
  private layers: CanvasRenderingContext2D[] = [];

  /** a transparent layer as big as the view */
  private layer(i: number, v: View): CanvasRenderingContext2D {
    const c = (this.layers[i] ??= document.createElement('canvas').getContext('2d')!);
    if (c.canvas.width !== v.w || c.canvas.height !== v.h) { c.canvas.width = v.w; c.canvas.height = v.h; }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, v.w, v.h);
    c.imageSmoothingEnabled = true;
    return c;
  }

  /** calls a visitor (kept off-stage until its skin is painted) */
  call(v: View, whale: boolean) {
    const z = 1 / (v.zoom || 1), seed = Math.floor(Math.random() * 1e6), any = { pass: null, ph: Math.random() * TAU, bend: 0, fade: 0, met: false };
    if (whale) {
      // any direction, with a preference for those where the screen leaves it room to be huge
      const size = (h: number) => { const [bx, by] = whaleBox(h); return 0.79 * Math.min(v.w / bx, v.h / by) / 2; };
      const a = Math.random() * TAU, b = Math.random() * TAU, h = size(a) > size(b) ? a : b, len = Math.floor(size(h)), [bx, by] = whaleBox(h);
      // beside the koi as far as it still shows whole
      const room = Math.min((v.w / 2 - bx * len) / Math.max(0.05, Math.abs(Math.sin(h))), (v.h / 2 - by * len) / Math.max(0.05, Math.abs(Math.cos(h))), len * 0.3);
      this.who = { ...any, whale, len, half: len / 2, base: 32 * z, skins: whaleSkins(len, seed), h, off: (Math.random() * 2 - 1) * room };
    } else {
      const R = Math.round((34 + Math.random() * 24) * z);
      this.who = { ...any, whale, len: R * 2, half: R * 1.75, base: (36 + Math.random() * 12) * z, skins: [raySkin(R, seed, Math.random() < 0.35)], h: Math.random() * TAU, off: (Math.random() * 2 - 1) * Math.min(v.w, v.h) * 0.36 };
    }
  }

  /** on the floor, under the water tint and every koi */
  draw(ctx: CanvasRenderingContext2D, v: View, player: KoiBody, dt: number) {
    const a = this.who;
    if (!a) {
      if ((this.look -= dt) > 0) return;
      if (this.next > 0) {
        this.look = 1;
        if (deepness(player.x, player.y) > 0.7) this.next--;
        return;
      }
      // deep here, and still deep where the koi will be when it comes by
      this.look = 0.5;
      const ca = Math.cos(player.heading) * player.speed, sa = Math.sin(player.heading) * player.speed;
      if ([0, 3, 6].some(s => deepness(player.x + ca * s, player.y + sa * s) < 0.7)) return;
      this.call(v, Math.random() < 0.25);
      this.next = 150 + Math.random() * 210;
      return;
    }
    if (!a.pass) {
      let ready = true;
      for (const s of a.skins) if (ready) ready = s.build(a.whale ? 14 : 24);
      if (!ready) return;
      a.pass = startPass(v, player, a.h, a.base, a.half, a.off);
      a.fade = deepness(player.x, player.y) > 0.4 ? 1 : 0;
    }
    const p = a.pass;
    if (!stepPass(p, v, player, a.base, a.half, a.whale ? 0.07 : 0.3, dt)) {
      if (!a.met) this.next = Math.min(this.next, 10);   // the koi swam off another way: one more try soon
      this.who = null;
      return;
    }
    const x = screenX(v, p.x), y = screenY(v, p.y);
    if (x > 0 && y > 0 && x < v.w && y < v.h) a.met = true;
    // the faster it swims, the faster it beats
    a.ph += dt * (a.whale ? 1.5 : 2.9) * (0.75 + 0.25 * Math.min(2, p.sp / a.base));
    a.bend = damp(a.bend, p.turn / Math.max(30, p.sp), 2, dt);
    // it sinks out of sight where the water gets shallow
    a.fade = damp(a.fade, deepness(p.x, p.y) > 0.3 ? 1 : 0, 1.5, dt);
    if (x < -a.half || y < -a.half || x > v.w + a.half || y > v.h + a.half || a.fade < 0.01) return;
    const L = this.layer(0, v), S = this.layer(1, v);
    this.pose(L, a, x, y, false);
    S.drawImage(L.canvas, 0, 0);
    S.globalCompositeOperation = 'source-in'; S.fillStyle = '#06141c'; S.fillRect(0, 0, v.w, v.h);
    const off = Math.round(a.len * (a.whale ? 0.03 : 0.1));
    ctx.globalAlpha = 0.3 * a.fade;
    ctx.drawImage(S.canvas, off, Math.round(off * 1.3));
    ctx.globalAlpha = 0.93 * a.fade;
    ctx.drawImage(L.canvas, 0, 0);
    ctx.globalAlpha = 1;
  }

  /** the luminous patterns, after the night tint; `cut` removes the koi swimming above */
  drawGlow(ctx: CanvasRenderingContext2D, v: View, night: number, cut: (c: CanvasRenderingContext2D) => void) {
    const a = this.who;
    if (!a?.pass || !a.skins[0].glow || a.fade < 0.02) return;
    const x = screenX(v, a.pass.x), y = screenY(v, a.pass.y);
    if (x < -a.half || y < -a.half || x > v.w + a.half || y > v.h + a.half) return;
    const L = this.layer(2, v);
    this.pose(L, a, x, y, true);
    L.globalCompositeOperation = 'destination-out';
    cut(L);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = a.fade * (0.3 + 0.4 * night) * (0.8 + 0.2 * Math.sin(a.ph * 0.7));
    ctx.drawImage(L.canvas, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private pose(c: CanvasRenderingContext2D, a: Visitor, x: number, y: number, glow: boolean) {
    c.translate(x, y);
    c.rotate(a.pass!.h);
    const m = c.getTransform();
    if (a.whale) this.whale(c, a, m); else this.ray(c, a, m, glow);
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** the wave of each stroke runs down the body to the flukes, which rise and fall; the long flippers scull */
  private whale(c: CanvasRenderingContext2D, a: Visitor, m: DOMMatrix) {
    const { len, ph, bend } = a, [skin, fin] = a.skins;
    for (const side of [1, -1]) {
      c.setTransform(m);
      c.scale(1, side);
      c.translate(len * 0.19, len * 0.08);
      c.rotate(0.13 * Math.sin(ph * 0.5 + side * 0.25) + side * bend * len * 0.15);
      c.scale(1, 0.95 + 0.05 * Math.cos(ph * 0.5 + side * 0.25));   // rising or sinking, a flipper looks shorter
      c.translate(-len * 0.19, -len * 0.08);
      c.drawImage(fin.cv, fin.x, fin.y);
    }
    const N = 72, ds = len / N, at = len * 0.12, stops: [number, number][] = [];
    const slope = (u: number) => { const q = clamp((at - u) / (len * 0.62), 0, 1); return (0.03 + 0.62 * q * q) * Math.sin(ph - q * 2.6); };
    // from the shoulders outward: forward to the nose, back to the flukes
    for (const dir of [1, -1]) {
      let px = at, py = bend * at * at / 2, z = 0;
      for (let u = at; dir > 0 ? u < len / 2 : u > -len / 2; u += dir * ds) {
        const s = slope(u + dir * ds / 2), th = bend * u, k = Math.cos(s);
        z += -dir * Math.sin(s) * ds;
        const nx = px + dir * Math.cos(th) * ds * k, ny = py + dir * Math.sin(th) * ds * k;
        const u0 = dir > 0 ? u : u - ds, sx = u0 - skin.x;
        c.setTransform(m);
        c.translate(dir > 0 ? px : nx, dir > 0 ? py : ny);
        c.rotate(th);
        c.scale(k, 1 + z / len * 0.9);
        // each slice runs a little under the next: no seam between them
        const from = Math.max(0, sx - 1), w = Math.min(skin.w - from, ds + 2);
        if (w > 0) c.drawImage(skin.cv, from, 0, w, skin.h, from - sx, skin.y, w, skin.h);
        stops.push([clamp(0.5 + nx / len, 0, 1), s * 0.5]);
        px = nx; py = ny;
      }
    }
    c.setTransform(m);
    this.shade(c, c.createLinearGradient(-len / 2, 0, len / 2, 0), stops.filter((_, i) => i % 4 === 0), len);
  }

  /** the wings ripple from the shoulders out, the tips a beat late; the tail trails behind in slow waves */
  private ray(c: CanvasRenderingContext2D, a: Visitor, m: DOMMatrix, glow: boolean) {
    const R = a.len / 2, { ph, bend } = a, skin = a.skins[0], img = glow ? skin.glow! : skin.cv;
    const cut = Math.round(-0.62 * R - skin.x);                    // where the tail begins, in the texture
    // tail, from its root
    const step = Math.max(2, R * 0.05), th0 = 0.11 * R + 2;
    let px = cut + skin.x + 1, py = 0;
    for (let s = cut + 1; s > 0; s -= step) {
      const q = 1 - s / cut, th = -bend * R * 2.5 * q - Math.sin(ph * 0.6 - q * 3.4) * 0.42 * q;
      const nx = px - Math.cos(th) * step, ny = py - Math.sin(th) * step, w = Math.min(s, step + 1);
      c.setTransform(m);
      c.translate(px, py);
      c.rotate(th);
      c.scale(1, 1 - 0.72 * q);                                    // thinner and thinner
      c.drawImage(img, s - w, -skin.y - th0 / 2, w, th0, -w, -th0 / 2, w, th0);
      px = nx; py = ny;
    }
    const N = 22, dw = R / N, stops: [number, number][] = [];
    for (const side of [1, -1]) {
      let w = 0, z = 0;
      for (let i = 0; i < N; i++) {
        const q = (i + 0.5) / N, roll = 0.95 * Math.min(1, q * 1.7) * Math.sin(ph - q * 1.5) + side * bend * R * 0.5;
        const k = Math.max(0.35, Math.cos(roll)), t0 = i * dw;
        z += Math.sin(roll) * dw;
        c.setTransform(m);
        c.scale(1, side);
        c.translate(-q * q * R * 0.1 * Math.cos(ph - q * 1.5), w);   // the tips give way to the water
        c.scale(1 + z / R * 0.12, k);
        const top = side > 0 ? t0 - skin.y : -t0 - dw - skin.y, pad = 1;
        // (the far side is drawn mirrored: flipped back while drawing)
        c.scale(1, side);
        c.drawImage(img, cut, top - pad, skin.w - cut, dw + pad * 2, cut + skin.x, (side > 0 ? 0 : -dw) - pad, skin.w - cut, dw + pad * 2);
        w += dw * k;
        if (i % 3 === 0) stops.push([clamp(0.5 + side * w / (2 * R), 0, 1), Math.cos(ph - q * 1.5) * 0.28 * q]);
      }
    }
    if (glow) return;
    c.setTransform(m);
    this.shade(c, c.createLinearGradient(0, -R, 0, R), stops, R * 4);
  }

  /** light and shadow rolling over the moving body */
  private shade(c: CanvasRenderingContext2D, g: CanvasGradient, stops: [number, number][], size: number) {
    for (const [at, l] of stops.sort((p, q) => p[0] - q[0])) g.addColorStop(at, veil(l));
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = g;
    c.fillRect(-size, -size, size * 2, size * 2);
    c.globalCompositeOperation = 'source-over';
  }
}
