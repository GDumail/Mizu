import { clamp, damp, hash2, TAU, vnoise, type RGB } from '../../core/math';
import type { KoiBody } from '../koi/body';
import type { View } from '../koi/render';
import { biomeAt, type BiomeW } from './biomes';
import { Whale } from './whale';

// ---------------------------------------------------------------- crossing the view

/** something crossing the pond under (or over) the koi: it only ever moves the way it points (`h`), and
 *  passes beside the middle of the view, by (ox, oy). `turn`: how fast it is turning (rad/s) */
export interface Pass { x: number; y: number; h: number; sp: number; turn: number; ox: number; oy: number;
  /** half the room it takes on screen */ ex: number; ey: number;
  /** how far from its mark it will pass, as things stand (infinite once gone by) */ miss: number;
  /** it has come into view: from then on it goes its own way, and can be followed */ seen?: boolean }

/** position on the canvas (drawn from the camera's rounded place; the canvas itself is then slid by the
 *  rounding, so something gliding along with the camera stays steady on screen) */
export const screenX = (v: View, x: number) => (x - v.camX) * v.ppu + v.w / 2;
export const screenY = (v: View, y: number) => (y - v.camY) * v.ppu + v.h / 2;

/** keeps gaining on the koi when both go the same way, and never dawdles while the koi swims across */
const cruise = (h: number, player: KoiBody, base: number) => Math.max(base + player.speed * 0.5, player.speed * Math.cos(player.heading - h) + base);

/** starts just out of sight, placed so that its path and the koi's meet */
export function startPass(v: View, player: KoiBody, h: number, base: number, half: number, off = 0, wide = half): Pass {
  const ac = Math.abs(Math.cos(h)), as = Math.abs(Math.sin(h)), ex = ac * half + as * wide, ey = as * half + ac * wide;
  const sp = cruise(h, player, base), ox = -Math.sin(h) * off, oy = Math.cos(h) * off;
  let rx = Math.cos(h) * sp - Math.cos(player.heading) * player.speed, ry = Math.sin(h) * sp - Math.sin(player.heading) * player.speed;
  const n = Math.hypot(rx, ry) || 1;
  rx /= n; ry /= n;
  const d = Math.min((v.w / 2 + ex + Math.abs(ox)) / Math.max(Math.abs(rx), 1e-3), (v.h / 2 + ey + Math.abs(oy)) / Math.max(Math.abs(ry), 1e-3)) + 8;
  return { x: v.camX + ox - rx * d, y: v.camY + oy - ry * d, h, sp, turn: 0, ox, oy, ex, ey, miss: 0 };
}

/**
 * Until it comes into view, swims on curving gently (at most `agile` rad/s) toward where the koi is
 * heading, fast enough to meet it. Once seen it goes its own way at its own pace, so the koi can follow it
 * as long as it likes: it only leaves once a whole screen away from the view. False once gone.
 */
export function stepPass(p: Pass, v: View, player: KoiBody, base: number, agile: number, dt: number): boolean {
  const x = p.x - v.camX, y = p.y - v.camY;
  p.seen ||= Math.abs(x) < v.w / 2 + p.ex * 0.5 && Math.abs(y) < v.h / 2 + p.ey * 0.5;
  if (p.seen) {
    p.turn = damp(p.turn, 0, 0.6, dt);
    p.h += p.turn * dt;
    p.sp = damp(p.sp, base, 0.5, dt);
    p.x += Math.cos(p.h) * p.sp * dt;
    p.y += Math.sin(p.h) * p.sp * dt;
    p.miss = 0;
    return Math.abs(x) < v.w * 1.5 + p.ex && Math.abs(y) < v.h * 1.5 + p.ey;
  }
  const rx = Math.cos(p.h) * p.sp - Math.cos(player.heading) * player.speed, ry = Math.sin(p.h) * p.sp - Math.sin(player.heading) * player.speed;
  const dx = x - p.ox, dy = y - p.oy, eta = -(dx * rx + dy * ry) / Math.max(1, rx * rx + ry * ry);
  p.miss = eta > 0 ? Math.hypot(dx + rx * eta, dy + ry * eta) : Infinity;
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
  const out = Math.abs(x) > v.w / 2 + p.ex + 10 || Math.abs(y) > v.h / 2 + p.ey + 10;
  return !(out && eta <= 0) && Math.hypot(x, y) < (v.w + v.h + p.ex + p.ey) * 1.6;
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

/** a ray of half-span R: one of three outlines, one of five patterns, never quite the same on both wings, sometimes luminous */
function raySkin(R: number, seed: number, lit: boolean): Skin {
  const r = (k: number) => hash2(seed, k, 811);
  const shape = Math.floor(r(1) * 3), kind = Math.floor(r(2) * 5), [back, pat] = RAYS[Math.floor(r(3) * RAYS.length)];
  const mark = lit ? LIGHTS[Math.floor(r(4) * LIGHTS.length)] : pat;
  const cell = 0.15 + r(5) * 0.1, freq = 9 + r(6) * 8, lop = (r(7) - 0.5) * 0.1;
  const W = Math.ceil(R * 2.45), H = R * 2 + 4;
  return new Skin(Math.round(R * 0.65) - W, -H / 2, W, H, (px, py, o) => {
    // one wing a touch shorter than the other; w: across the body, signed
    const u = px / R, w = py / R, t = Math.abs(w) * (w * lop > 0 ? 1 + Math.abs(lop) : 1), warp = vnoise(u * 4 + 60, w * 4 + 60, seed + 9) - 0.5;
    let lead: number, trail: number;
    if (shape === 0) { lead = 0.42 - 0.55 * t ** 1.6; trail = -0.5 + 0.37 * t ** 0.7; }              // manta
    else if (shape === 1) { lead = 0.5 - 0.72 * t ** 1.15; trail = -0.46 + 0.24 * t ** 1.4; }         // eagle ray
    else { const k = Math.sqrt(Math.max(0, 1 - (t / 0.86) ** 2)); lead = 0.55 * k ** 0.8; trail = -0.6 * k ** 0.8; } // stingray
    const body = t < 1 && u < lead && u > trail;
    const horn = shape === 0 && u >= lead && u < 0.57 && t > 0.09 && t < 0.17;
    const tail = u <= trail && u > -1.75 && t < 0.042;
    if (!body && !horn && !tail) return false;
    let l = 1.12 - t * 0.32 + (t < 0.16 ? 0.1 : 0) + warp * 0.22;
    if (body && Math.min(lead - u, u - trail) < 1.6 / R) l *= 0.62;                                    // outline
    let m = 0;
    if (body && Math.min(lead - u, u - trail) > 0.05) {
      if (kind < 2) {                                                                                  // spots, or rings
        const a = Math.floor(u / cell), b = Math.floor(w / cell);
        const d = Math.hypot(u - (a + 0.3 + 0.4 * hash2(a, b, seed)) * cell, w - (b + 0.3 + 0.4 * hash2(a, b, seed + 1)) * cell) / cell;
        const s = 0.18 + 0.2 * hash2(a, b, seed + 2);
        m = kind === 0 ? (d < s ? 1 : 0) : d < s + 0.1 && d > s - 0.08 ? 1 : 0;
      } else if (kind === 2) m = Math.sin((u + t * 0.9 + warp * 0.16) * freq * 1.6) > 0.5 + warp * 0.5 ? 1 : 0;                  // chevrons
      else if (kind === 3) m = Math.abs(vnoise(u * 5 + 40, w * 5 + 40, seed) - 0.5) < 0.06 ? 1 : 0;    // marbling
      else m = Math.hypot((u + t * 0.5 - 0.22 + (w > 0 ? lop : -lop)) * 2.6, t - 0.42 + lop * Math.sign(w)) < 0.24 + warp * 0.12 + lop * Math.sign(w) || t < 0.045 - u * u * 0.4 ? 1 : 0; // a slash on each wing
    }
    const eye = body && Math.hypot(u - (shape === 2 ? 0.28 : 0.3), t - 0.13) < 0.035 + 0.4 / R;
    const c = m ? mark : back;
    if (eye) { o[0] = 14; o[1] = 18; o[2] = 24; return true; }
    o[0] = c[0] * l; o[1] = c[1] * l; o[2] = c[2] * l;
    if (lit && m) o[3] = 0.6;
    return true;
  }, lit);
}

// ---------------------------------------------------------------- the visitors

/** `roll`: which side of a whale we see; `spin`: how fast it turns over (rad/s) */
interface Visitor { /** art pixels per pixel of its picture */ chunk: number; whale: Whale | null; skin: Skin | null; roll: number; spin: number; len: number; half: number; base: number; pass: Pass | null; h: number; off: number; ph: number; bend: number; fade: number; met: boolean; tries: number }

const tmpW = {} as BiomeW;
const deepness = (x: number, y: number) => { const w = biomeAt(x, y, tmpW, true); return w.deep + w.kelp + w.crystal; };

/** lighter (>0) or darker (<0) veil for a slope of the body */
const veil = (l: number) => (l > 0 ? `rgba(190,225,240,${(l * 0.8).toFixed(3)})` : `rgba(4,16,26,${(-l).toFixed(3)})`);

/**
 * Rare visitors of the deep waters, passing near or under the koi from any direction: rays (each with its own
 * pattern, some faintly luminous) and, rarer still, an immense whale.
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

  /** a transparent layer as big as the view, drawn in pixels `chunk` times bigger */
  private layer(i: number, v: View, chunk = 1): CanvasRenderingContext2D {
    const c = (this.layers[i] ??= document.createElement('canvas').getContext('2d')!);
    const w = chunk > 1 ? Math.ceil(v.w / chunk) + 2 : v.w, h = chunk > 1 ? Math.ceil(v.h / chunk) + 2 : v.h;
    if (c.canvas.width !== w || c.canvas.height !== h) { c.canvas.width = w; c.canvas.height = h; }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, w, h);
    c.imageSmoothingEnabled = true;
    return c;
  }

  /** calls a visitor (kept off-stage until its skin is painted) */
  call(v: View, whale: boolean) {
    const z = 1 / (v.zoom || 1), seed = Math.floor(Math.random() * 1e6), any = { pass: null, h: Math.random() * TAU, ph: Math.random() * TAU, bend: 0, fade: 0, met: false, tries: 0, off: (Math.random() * 2 - 1) * Math.min(v.w, v.h) * 0.36 };
    if (whale) {
      // far longer than the screen: it goes by like a landscape
      const len = Math.min(1500, Math.round(Math.sqrt(v.w * v.h) * 2.5)), r = Math.random(), tilt = (Math.random() - 0.5) * 0.6;
      // its back, its profile (either side), its belly, or slowly turning over
      const roll = r < 0.28 ? tilt : r < 0.56 ? (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2 + tilt : r < 0.72 ? Math.PI + tilt : Math.random() * TAU;
      const spin = r < 0.72 ? 0 : (Math.random() < 0.5 ? -1 : 1) * (0.28 + Math.random() * 0.17);
      const chunk = Math.max(1, Math.round(1.2 * z));
      this.who = { ...any, chunk, whale: new Whale(Math.round(len / chunk), seed), skin: null, roll, spin, len, half: len / 2, base: 32 * z };
    } else {
      const R = Math.round((34 + Math.random() * 24) * z);
      this.who = { ...any, chunk: 1, whale: null, roll: 0, spin: 0, len: R * 2, half: R * 1.75, base: (36 + Math.random() * 12) * z, skin: raySkin(R, seed, Math.random() < 0.35) };
    }
  }

  private enter(a: Visitor, v: View, player: KoiBody) {
    a.tries++;
    a.pass = startPass(v, player, a.h, a.base, a.half, a.off, a.whale ? a.len * 0.3 : a.half);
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
      if (!(a.whale ? a.whale.build(2) : a.skin!.build(24))) return;
      this.enter(a, v, player);
      a.fade = deepness(player.x, player.y) > 0.4 ? 1 : 0;
    }
    // not seen yet, and the koi has changed its course: it comes from a better place
    if (!a.met && a.pass!.miss > Math.min(v.w, v.h) * 0.6 && a.tries < 40) this.enter(a, v, player);
    const p = a.pass!;
    if (!stepPass(p, v, player, a.base, a.whale ? 0.05 : 0.3, dt)) {
      if (!a.met) this.next = Math.min(this.next, 10);   // the koi swam off another way: one more try soon
      this.who = null;
      return;
    }
    const x = screenX(v, p.x), y = screenY(v, p.y);
    // any part of it in view?
    for (let k = -0.5; k <= 0.5 && !a.met; k += 0.1) {
      const m = a.len * (a.whale ? 0.12 : 0.6), X = x + Math.cos(p.h) * k * a.len, Y = y + Math.sin(p.h) * k * a.len;
      a.met = X > -m && Y > -m && X < v.w + m && Y < v.h + m;
    }
    // the faster it swims, the faster it beats
    a.roll += a.spin * dt;
    a.ph += dt * (a.whale ? 0.85 : 2.9) * (0.75 + 0.25 * Math.min(2, p.sp / a.base));
    a.bend = damp(a.bend, p.turn / Math.max(30, p.sp), 2, dt);
    // it rises into sight, then stays: the koi can follow it anywhere, shallows included
    a.fade = damp(a.fade, 1, a.whale ? 0.8 : 1.5, dt);
    if (x < -a.half || y < -a.half || x > v.w + a.half || y > v.h + a.half || a.fade < 0.01) return;
    const k = a.chunk, L = this.layer(0, v, k), S = this.layer(1, v, k), W = L.canvas.width, H = L.canvas.height;
    // big pixels travel with the whale (the layer itself slides), so they never crawl over its body
    const gx = Math.floor(x / k), gy = Math.floor(y / k), dx = k > 1 ? Math.round(x - gx * k) - k : 0, dy = k > 1 ? Math.round(y - gy * k) - k : 0;
    L.imageSmoothingEnabled = !a.whale;        // crisp pixels for the whale
    if (k > 1) this.pose(L, a, gx + 1, gy + 1, false); else this.pose(L, a, x, y, false);
    S.drawImage(L.canvas, 0, 0);
    S.globalCompositeOperation = 'source-in'; S.fillStyle = '#06141c'; S.fillRect(0, 0, W, H);
    const off = Math.round(a.len * (a.whale ? 0.02 : 0.1));
    ctx.globalAlpha = 0.3 * a.fade;
    ctx.drawImage(S.canvas, dx + off, dy + Math.round(off * 1.3), W * k, H * k);
    ctx.globalAlpha = 0.93 * a.fade;
    ctx.drawImage(L.canvas, dx, dy, W * k, H * k);
    ctx.globalAlpha = 1;
  }

  /** the luminous patterns, after the night tint; `cut` removes the koi swimming above */
  drawGlow(ctx: CanvasRenderingContext2D, v: View, night: number, cut: (c: CanvasRenderingContext2D) => void) {
    const a = this.who;
    if (!a?.pass || !a.skin?.glow || a.fade < 0.02) return;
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
    if (a.whale) return a.whale.draw(c, x, y, a.pass!.h, a.ph, a.roll + 0.07 * Math.sin(a.ph * 0.37), a.bend * a.chunk);
    c.translate(x, y);
    c.rotate(a.pass!.h);
    this.ray(c, a, c.getTransform(), glow);
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** the wings ripple from the shoulders out, the tips a beat late; the tail trails behind in slow waves */
  private ray(c: CanvasRenderingContext2D, a: Visitor, m: DOMMatrix, glow: boolean) {
    const R = a.len / 2, { ph, bend } = a, skin = a.skin!, img = glow ? skin.glow! : skin.cv;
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
        const q = (i + 0.5) / N, roll = (0.95 + side * 0.06) * Math.min(1, q * 1.7) * Math.sin(ph - q * (1.5 + side * 0.22))     // the two wings never beat quite alike
          + side * bend * R * 0.5;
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
