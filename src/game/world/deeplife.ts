import { clamp, damp, hash2, TAU, vnoise, type RGB } from '../../core/math';
import type { KoiBody } from '../koi/body';
import type { View } from '../koi/render';
import { biomeAt, type BiomeW } from './biomes';

// ---------------------------------------------------------------- crossing the view

/** something crossing the pond under (or over) the koi: it swims or flies along `h`, in the world */
export interface Pass { x: number; y: number; h: number; sp: number }

/** how far from the middle of the view something of half-length `half` is out of sight, along `h` */
const reach = (v: View, h: number, half: number) => (Math.abs(Math.cos(h)) * v.w + Math.abs(Math.sin(h)) * v.h) / 2 / v.ppu + half + 8;

/** starts out of sight, about to cross the middle of the view */
export function startPass(v: View, h: number, half: number): Pass {
  const d = reach(v, h, half);
  return { x: v.camX - Math.cos(h) * d, y: v.camY - Math.sin(h) * d, h, sp: 0 };
}

/**
 * Moves along its heading, always gaining `base` on the koi (a swimming koi would otherwise leave it
 * behind, out of sight). Still out of sight it lines up with the view; once seen it hardly sidesteps.
 * False once it has crossed.
 */
export function stepPass(p: Pass, v: View, player: KoiBody, base: number, half: number, dt: number): boolean {
  const ca = Math.cos(p.h), sa = Math.sin(p.h), d = reach(v, p.h, half);
  const along = player.speed * Math.cos(player.heading - p.h), across = player.speed * Math.sin(player.heading - p.h);
  const want = Math.max(base, along + base);
  p.sp = p.sp ? damp(p.sp, want, 2, dt) : want;
  const dx = p.x - v.camX, dy = p.y - v.camY;
  const u = dx * ca + dy * sa, w = -dx * sa + dy * ca;
  let side = 0;
  if (u < 0) {
    const eta = -u / Math.max(base * 0.5, p.sp - along);
    const max = u < -d * 0.9 ? 1e4 : p.sp * 0.22;
    side = clamp((across * eta - w) * 2, -max, max);
  }
  p.x += (ca * p.sp - sa * side) * dt;
  p.y += (sa * p.sp + ca * side) * dt;
  return u < d && Math.hypot(u, w) < d * 2.5;
}

/** comes from behind a swimming koi and overtakes it: both go the same way, so it stays in view a good while
 *  and never seems to slide sideways */
export const joinHeading = (player: KoiBody, spread: number) =>
  player.speed > 12 ? player.heading + (Math.random() - 0.5) * spread : Math.random() * TAU;

// ---------------------------------------------------------------- textures

type Px = (u: number, w: number, o: number[]) => boolean;   // o: r, g, b, glow (0-1)

/** a creature seen from above, nose toward +x, painted a few rows per frame (no hitch when it appears) */
class Skin {
  px: Uint32Array; glow: Uint32Array | null;
  private row = 0;
  /** `nose`: distance from the creature's centre to the texture's right edge */
  constructor(readonly w: number, readonly h: number, readonly nose: number, private paint: Px, glow: boolean) {
    this.px = new Uint32Array(w * h);
    this.glow = glow ? new Uint32Array(w * h) : null;
  }
  build(rows: number): boolean {
    const o = [0, 0, 0, 0];
    for (const end = Math.min(this.h, this.row + rows); this.row < end; this.row++) for (let x = 0; x < this.w; x++) {
      o[3] = 0;
      if (!this.paint(x + 0.5 - (this.w - this.nose), this.row + 0.5 - this.h / 2, o)) continue;
      const i = this.row * this.w + x;
      const c = (Math.min(255, o[2]) << 16 | Math.min(255, o[1]) << 8 | Math.min(255, o[0])) >>> 0;
      this.px[i] = (0xff000000 | c) >>> 0;
      if (this.glow && o[3] > 0) this.glow[i] = ((Math.round(o[3] * 255) << 24) | c) >>> 0;
    }
    return this.row >= this.h;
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
  const W = Math.ceil(R * 2.45), H = Math.ceil(R * 2) + 2;
  return new Skin(W, H, R * 0.65, (px, py, o) => {
    const u = px / R, t = Math.abs(py) / R;
    let lead: number, trail: number;
    if (shape === 0) { lead = 0.42 - 0.55 * t ** 1.6; trail = -0.5 + 0.37 * t ** 0.7; }              // manta
    else if (shape === 1) { lead = 0.5 - 0.72 * t ** 1.15; trail = -0.46 + 0.24 * t ** 1.4; }         // eagle ray
    else { const k = Math.sqrt(Math.max(0, 1 - (t / 0.86) ** 2)); lead = 0.55 * k ** 0.8; trail = -0.6 * k ** 0.8; } // stingray
    const body = t < 1 && u < lead && u > trail;
    const horn = shape === 0 && u >= lead && u < 0.57 && t > 0.09 && t < 0.17;
    const tail = u <= trail && u > -1.75 && t < 0.035 * (1 + (u + 1.75) * 0.5) * 0.7 + 0.4 / R;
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

function whaleSkin(len: number, seed: number): Skin {
  const base = WHALES[Math.floor(hash2(seed, 1, 821) * WHALES.length)];
  return new Skin(Math.ceil(len), Math.ceil(len * WHALE_SPAN * 2) + 2, len / 2, (px, py, o) => {
    const u = px / len, t = Math.abs(py) / len, edge = 1.6 / len;
    const hw = hull(u), body = t < hw;
    // flukes: swept back, with a notch between them
    const ft = t / 0.13, fl = -0.405 - 0.075 * ft ** 1.2, fb = -0.465 - 0.02 * ft - 0.014 * Math.sin(Math.PI * ft);
    const fluke = ft < 1 && u < fl && u > fb;
    // long flippers trailing from behind the head
    const s = (t - 0.075) / (WHALE_SPAN - 0.075), fc = 0.2 - 0.17 * s ** 1.15, ch = 0.036 * Math.sqrt(Math.max(0, 1 - s ** 3)) + 0.002;
    const fin = !body && s > 0 && s < 1 && Math.abs(u - fc) < ch;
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
  }, false);
}

// ---------------------------------------------------------------- the visitors

interface Visitor { whale: boolean; len: number; half: number; base: number; skin: Skin; pass: Pass | null; h: number; ph: number; fade: number }

const tmpW = {} as BiomeW;
const deepness = (x: number, y: number) => { const w = biomeAt(x, y, tmpW, true); return w.deep + w.kelp + w.crystal; };

/**
 * Rare visitors of the deep waters, passing right under the koi: rays (each with its own pattern,
 * some faintly luminous) and, rarer still, a whale: immense, yet never longer than the view.
 */
export class DeepLife {
  private who: Visitor | null = null;
  /** seconds of deep water before the next visitor */
  private next = 40 + Math.random() * 60;
  /** time before the waters are looked at again */
  private look = 0;
  private cv = document.createElement('canvas');
  private shade = document.createElement('canvas');
  private light = document.createElement('canvas');
  private img: ImageData | null = null;
  private frame = 0;

  /** calls a visitor (kept off-stage until its skin is painted) */
  call(v: View, player: KoiBody, whale: boolean): boolean {
    const z = 1 / (v.zoom || 1), seed = Math.floor(Math.random() * 1e6);
    if (whale) {
      // along the long side of the screen, where it has the room to be huge: waits for the koi to swim that way too
      const axis = v.h > v.w ? Math.PI / 2 : 0;
      const turn = Math.cos(player.heading - axis);
      if (player.speed > 12 && Math.abs(turn) < 0.75) return false;
      const len = Math.floor(Math.min(Math.max(v.w, v.h) * 0.88, Math.min(v.w, v.h) * 0.92 / (WHALE_SPAN * 2)));
      this.who = { whale, len, half: len / 2, base: 52 * z, skin: whaleSkin(len, seed), pass: null, h: axis + (turn < 0 ? Math.PI : 0), ph: 0, fade: 0 };
    } else {
      const R = Math.round((34 + Math.random() * 24) * z);
      this.who = { whale, len: R * 2, half: R * 1.75, base: (36 + Math.random() * 12) * z, skin: raySkin(R, seed, Math.random() < 0.35), pass: null, h: joinHeading(player, 0.9), ph: 0, fade: 0 };
    }
    return true;
  }

  /** on the floor, under the water tint and every koi */
  draw(ctx: CanvasRenderingContext2D, v: View, player: KoiBody, dt: number) {
    if (!this.who) {
      if (this.next > 0) {
        if ((this.look -= dt) > 0) return;
        this.look = 1;
        if (deepness(player.x, player.y) > 0.7) this.next--;
        return;
      }
      // deep here, and still deep where the koi will be when it comes by
      if ((this.look -= dt) > 0) return;
      this.look = 0.5;
      const ca = Math.cos(player.heading) * player.speed, sa = Math.sin(player.heading) * player.speed;
      if ([0, 3, 6].some(s => deepness(player.x + ca * s, player.y + sa * s) < 0.7)) return;
      this.next = this.call(v, player, Math.random() < 0.25) ? 150 + Math.random() * 210 : 0;
      return;
    }
    const a = this.who;
    if (!a.pass) {
      if (!a.skin.build(a.whale ? 14 : 24)) return;
      a.pass = startPass(v, a.h, a.half);
      a.fade = deepness(player.x, player.y) > 0.4 ? 1 : 0;
    }
    if (!stepPass(a.pass, v, player, a.base, a.half, dt)) { this.who = null; return; }
    a.ph += dt * (a.whale ? 1.5 : 3.2);
    // it sinks out of sight where the water gets shallow
    a.fade = damp(a.fade, deepness(a.pass.x, a.pass.y) > 0.3 ? 1 : 0, 1.5, dt);
    this.raster(a);
    const x = Math.round((a.pass.x - v.camX) * v.ppu + v.w / 2) - (this.cv.width >> 1), y = Math.round((a.pass.y - v.camY) * v.ppu + v.h / 2) - (this.cv.height >> 1);
    const off = Math.round(a.len * (a.whale ? 0.03 : 0.1));
    ctx.globalAlpha = 0.3 * a.fade;
    ctx.drawImage(this.shade, x + off, y + Math.round(off * 1.3));
    ctx.globalAlpha = (a.whale ? 0.92 : 0.95) * a.fade;
    ctx.drawImage(this.cv, x, y);
    ctx.globalAlpha = 1;
  }

  /** the luminous patterns, after the night tint; `cut` removes the koi swimming above */
  drawGlow(ctx: CanvasRenderingContext2D, v: View, night: number, cut: (c: CanvasRenderingContext2D, x: number, y: number) => void) {
    const a = this.who;
    if (!a?.pass || !a.skin.glow || a.fade < 0.02) return;
    const x = Math.round((a.pass.x - v.camX) * v.ppu + v.w / 2) - (this.cv.width >> 1), y = Math.round((a.pass.y - v.camY) * v.ppu + v.h / 2) - (this.cv.height >> 1);
    const L = this.light.getContext('2d')!;
    this.raster(a, true);
    L.globalCompositeOperation = 'destination-out';
    cut(L, -x, -y);
    L.globalCompositeOperation = 'source-over';
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = a.fade * (0.3 + 0.4 * night) * (0.8 + 0.2 * Math.sin(a.ph * 0.7));
    ctx.drawImage(this.light, x, y);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** the skin turned along the heading and brought to life, on the pond's own pixel grid */
  private raster(a: Visitor, glow = false) {
    const { skin, half } = a, W = skin.w, H = skin.h, ox = W - skin.nose, oy = H / 2;
    const ca = Math.cos(a.pass!.h), sa = Math.sin(a.pass!.h), ac = Math.abs(ca), as = Math.abs(sa);
    // just the box the turned skin needs
    const BW = 2 * Math.ceil(ac * half + as * oy) + 4, BH = 2 * Math.ceil(as * half + ac * oy) + 4;
    const cv = glow ? this.light : this.cv;
    if (cv.width !== BW || cv.height !== BH) { cv.width = BW; cv.height = BH; }
    if (this.img?.width !== BW || this.img.height !== BH) { this.img = new ImageData(BW, BH); this.frame = 0; }
    // a whale is slow and huge: its picture is remade every third frame, and only moved in between
    if (a.whale && this.frame++ % 3) return;
    const buf = new Uint32Array(this.img.data.buffer), src = glow ? skin.glow! : skin.px;
    buf.fill(0);
    const beat = Math.sin(a.ph);
    const R = a.len / 2;
    for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) {
      const dx = x - (BW >> 1), dy = y - (BH >> 1);
      let u = dx * ca + dy * sa, w = -dx * sa + dy * ca;
      const t = w < 0 ? -w : w;
      if (t > oy) continue;
      if (a.whale) {
        const k = u / a.len;
        if (k < -0.1) {                                        // the tail rises and falls: seen from above, it shortens
          const q = (-0.1 - k) / 0.4;
          u -= q * q * (0.5 + 0.5 * beat) * a.len * 0.035;
        } else if (t > a.len * 0.1) u += (t - a.len * 0.1) * 0.16 * Math.sin(a.ph * 0.5);  // flippers sculling
      } else {
        const q = t / R;
        w *= 1 + q * (0.1 + 0.14 * beat);                      // wings rising and falling, the tips a beat late
        u += q * q * R * 0.14 * Math.sin(a.ph - 1.2);
        if (u < -R * 0.5) w += Math.sin(a.ph * 0.8 + u / R * 2.4) * (-u / R - 0.5) * R * 0.1;   // the tail trails along
      }
      const tx = Math.floor(u + ox), ty = Math.floor(w + oy);
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      buf[y * BW + x] = src[ty * W + tx];
    }
    cv.getContext('2d')!.putImageData(this.img, 0, 0);
    if (!glow) {
      const s = this.shade;
      if (s.width !== BW || s.height !== BH) { s.width = BW; s.height = BH; }
      const c = s.getContext('2d')!;
      c.globalCompositeOperation = 'copy'; c.drawImage(cv, 0, 0);
      c.globalCompositeOperation = 'source-in'; c.fillStyle = '#06141c'; c.fillRect(0, 0, BW, BH);
    }
  }
}
