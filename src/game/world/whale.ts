import { clamp, fbm, hash2, smoothstep, TAU, vnoise, type RGB } from '../../core/math';

/**
 * A whale in the round. Its whole skin (back, flanks, throat and belly) is painted once, unrolled; every frame the
 * half facing us is wrapped around the body for its current roll, then laid in thin slices along a moving spine.
 * Flippers, flukes and dorsal fin are placed in space, so they foreshorten and pass in front or behind as it rolls.
 *
 * Roll: 0 = we see its back, a quarter turn = its profile, half a turn = its belly.
 * Lengths are in body lengths; u runs from the flukes (-0.5) to the nose (0.5).
 */

/** from the darkest blue of the back to the white of the throat */
const RAMP: RGB[] = [[18, 32, 66], [26, 46, 92], [36, 64, 122], [50, 88, 152], [76, 120, 184], [118, 166, 212], [172, 210, 234], [226, 242, 246]];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/** the same tones for one whale: a darker or paler blue, leaning very slightly one way or the other */
const tinted = (shade: number, hue: number): RGB[] => RAMP.map((c, i) => {
  const k = shade < 0 ? -shade * 0.4 * (1 - i / 9) : shade * 0.36 * (1 - i / 7), to = shade < 0 ? [4, 10, 26] : [160, 196, 220];
  return c.map((v, j) => Math.round(v + (to[j] - v) * k + [3, -4, 1][j] * hue)) as RGB;
});
/** a tone (0-7) at a pixel: flat steps, dithered into each other */
function dither(ramp: RGB[], d: Uint8ClampedArray, i: number, tone: number, x: number, y: number) {
  const c = ramp[clamp(Math.floor(tone + (BAYER[(y & 3) * 4 + (x & 3)] / 16 - 0.5) * 0.55 + 0.5), 0, 7)];
  d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
}

/** uneven patches, warped so that no grid shows */
const blot = (x: number, y: number, seed: number) => fbm(x + vnoise(y * 1.7, x * 1.7, seed + 40) * 1.6, y + vnoise(x * 1.7, y * 1.7, seed + 41) * 1.6, seed, 3);

/** noise around the body (s: signed angle from the back): different on each side, joined without a seam along the belly */
function around(x: number, s: number, f: number, seed: number): number {
  const v = vnoise(x, s * f, seed), m = Math.PI - Math.abs(s);
  if (m > 0.5) return v;
  return v + (vnoise(x, (s - Math.sign(s) * TAU) * f, seed) - v) * 0.5 * (1 - m / 0.5);
}

// u, height of the back, depth of the belly (both from the spine), half width. The top of the head runs level with the back
// to the tip of the snout; the throat sweeps up to meet it in an S, leaving a thin, almost flat snout.
// From above the oval of the body simply goes on to its end
const SHAPE = [
  [-0.435, 0.002, 0.002, 0.001], [-0.42, 0.0065, 0.0065, 0.006], [-0.395, 0.012, 0.012, 0.0115], [-0.35, 0.021, 0.0215, 0.0205], [-0.24, 0.046, 0.048, 0.044],
  [-0.1, 0.067, 0.08, 0.072], [0.04, 0.072, 0.107, 0.089], [0.13, 0.071, 0.12, 0.094], [0.2, 0.069, 0.121, 0.0925], [0.26, 0.068, 0.108, 0.0875],
  [0.31, 0.067, 0.083, 0.0805], [0.36, 0.066, 0.05, 0.0705], [0.4, 0.065, 0.026, 0.06], [0.44, 0.063, 0.008, 0.0465], [0.465, 0.0605, 0.0005, 0.0355],
  [0.477, 0.0575, -0.0045, 0.0305], [0.487, 0.053, -0.0115, 0.0245], [0.494, 0.0475, -0.019, 0.0182], [0.498, 0.0415, -0.0265, 0.0118], [0.5, 0.0345, -0.033, 0.004],
];
/** a smooth curve through points [x, ...values] */
function curve(pts: number[][], k: number, x: number): number {
  let i = 0;
  while (i < pts.length - 2 && x > pts[i + 1][0]) i++;
  const at = (j: number) => pts[clamp(j, 0, pts.length - 1)];
  const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], h = c[0] - b[0], t = clamp((x - b[0]) / h, 0, 1);
  const m0 = i ? (c[k] - a[k]) / (c[0] - a[0]) * h : c[k] - b[k], m1 = c === d ? c[k] - b[k] : (d[k] - b[k]) / (d[0] - b[0]) * h;
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * c[k] + (t3 - t2) * m1;
}
const LUT = 512, U0 = -0.435, U1 = 0.5;
const FORM = [1, 2, 3].map(k => Float32Array.from({ length: LUT + 1 }, (_, n) => curve(SHAPE, k, U0 + (U1 - U0) * n / LUT)));
const form = (k: number, u: number) => FORM[k][clamp(Math.round((u - U0) / (U1 - U0) * LUT), 0, LUT)];

/** where the mouth runs, as an angle around the body from the middle of the back */
const mouth = (u: number) => { const q = clamp((0.495 - u) / 0.235, 0, 1); return 1.42 + 0.34 * smoothstep(0.55, 0.95, q); };
const EYE_U = 0.283, EYE_A = mouth(EYE_U) - 0.3;

/** how far the flippers reach, and how far apart the flukes' tips are from the middle */
const FLIPPER = 0.27, FLUKE = 0.2;
/** the flukes, in half spans: for each distance from the middle, where they begin and end behind the wrist of the tail.
 *  The front edge flares out of the tail and sweeps back to curled tips; the rear edge runs from a notch in the middle */
const FLUKES = [
  [0, -0.06, 0.64], [0.05, -0.05, 0.715], [0.1, -0.02, 0.76], [0.15, 0.1, 0.79], [0.22, 0.185, 0.81], [0.32, 0.255, 0.825], [0.52, 0.375, 0.85],
  [0.74, 0.575, 0.905], [0.89, 0.755, 0.97], [0.97, 0.9, 1.03], [1, 1.0, 1.07], [1.015, 1.075, 1.085],
];
/** where the flukes hang on the spine, and the wrist of the tail just ahead of it */
const HANG = -0.4, WRIST = 0.055;

interface Sheet { cv: HTMLCanvasElement; img: ImageData; x: number; y: number; row: number; paint: (px: number, py: number, i: number, d: Uint8ClampedArray) => void }

export class Whale {
  /** the unrolled skin: one row per angle, starting at the back (with a few rows more, to wrap around) */
  private skin = document.createElement('canvas');
  private wrap = document.createElement('canvas').getContext('2d')!;
  private sheets: Sheet[];
  private TH: number; private V: number;
  ready = false;
  /** its own blues, and what else tells it from the next whale */
  private ramp: RGB[];
  private look: { mottle: number; navel: number; pleat: number; crust: number; lop: number[]; scars: number[][] };

  constructor(readonly len: number, seed: number) {
    const r = (k: number) => hash2(seed, k, 831);
    this.ramp = tinted(r(1) * 2 - 1, r(2) * 2 - 1);
    this.look = {
      mottle: 0.6 + r(3) * 0.9, navel: (r(4) - 0.5) * 0.16, pleat: 0.102 + r(5) * 0.028, crust: 0.64 + r(6) * 0.13, lop: [(r(7) - 0.5) * 0.4, (r(8) - 0.5) * 0.4],
      // old scratches, anywhere: u, angle around the body, slant, length
      scars: Array.from({ length: 2 + Math.floor(r(9) * 5) }, (_, k) => [r(20 + k) * 0.6 - 0.32, (r(30 + k) - 0.5) * 4.4, (r(40 + k) - 0.5) * 1.6, 0.012 + r(50 + k) * 0.04]),
    };
    const ink = (d: Uint8ClampedArray, i: number, tone: number, x: number, y: number) => dither(this.ramp, d, i, tone, x, y);
    this.TH = Math.round(len * 0.25) * 2;
    this.V = Math.round(len * 0.2);
    const sheet = (x: number, y: number, w: number, h: number, paint: Sheet['paint']): Sheet => {
      const cv = document.createElement('canvas');
      cv.width = 0;                                                       // until it is painted
      return { cv, img: new ImageData(Math.ceil(w), Math.ceil(h)), x: Math.floor(x), y: Math.floor(y), row: 0, paint };
    };
    const L = len, F = FLIPPER * L, K = FLUKE * L;
    const flipper = (under: boolean, side: number): Sheet['paint'] => (px, py, i, d) => {
      const s = py / F, x = px / F;
      if (s > 1 || s < -0.12) return;
      const root = s < 0.12 ? Math.sqrt(Math.max(0, 1 - ((0.12 - s) / 0.24) ** 2)) : 1;                    // rounded into the body
      const p = Math.max(0, s), xc = -0.3 * p ** 1.35, ch = (0.135 - 0.05 * p) * Math.sqrt(Math.max(0, 1 - p ** 7)) * root;
      // the front edge is knobbly
      const lead = xc + ch + 0.012 * Math.abs(Math.sin(p * (17 + side * 1.6) + side)) * (1 - p * 0.4), back = xc - ch;
      if (x > lead || x < back) return;
      const n = blot(px * 0.035 + 9 + side * 50, py * 0.035, seed), e = (lead - x) * F, b = (x - back) * F;
      let t = under ? 5.6 + (n - 0.5) * 2.2 - p * 0.4 : 2.4 + (n - 0.5) * 1.3 - (x - xc) * 4;
      if (e < 3.2) t = under ? 4.2 : 6.4;                                  // a pale rim of light along the front
      else if (e < 5) t = under ? 5 : 4.6;
      if (b < 1.8) t -= 1.6;
      if (hash2(Math.floor(px / 3), Math.floor(py / 3), seed + 5 + side) > 0.975) t += 1.4;
      ink(d, i, t, px | 0, py | 0);
    };
    const fluke = (under: boolean): Sheet['paint'] => (px, py, i, d) => {
      const t = Math.abs(py) / K, b = (WRIST * L - px) / K;
      if (t > 1.015) return;
      const lead = curve(FLUKES, 1, t);
      // the rear edge is scalloped, more so in its middle
      const back = curve(FLUKES, 2, t) + 0.016 * Math.sin(t * (py > 0 ? 34 : 29) + (py > 0 ? 0 : 1)) * Math.sin(Math.PI * clamp((t - 0.08) / 0.85, 0, 1));
      if (b < lead || b > back) return;
      const n = blot(px * 0.03, py * 0.03 + 30, seed + 1), e = (b - lead) * K, r = (back - b) * K;
      let tone = under ? 5.2 + (n - 0.5) * 2.6 - smoothstep(0.6, 1, t) * 2 : 1.35 + (n - 0.5) * 0.6;
      // long strokes fanning out from the tail toward the rear edge
      const fan = Math.atan2(t, b + 0.25) * 17 + (n - 0.5) * 1.2 + (py > 0 ? 0 : 60.4), k = fan - Math.floor(fan), far = Math.hypot(t, b);
      const run = vnoise(far * 7 + Math.floor(fan) * 5.3, Math.floor(fan) * 3.1, seed + 12);
      if (t > 0.12 && k < 0.5 && run > 0.36 && e > 0.03 * K && r > 0.03 * K) tone += under ? -1.7 : 1.9;
      if (e < 1.5 || r < 1.5) tone = under ? 2.4 : 0.3;
      ink(d, i, tone, px | 0, py | 0);
    };
    this.sheets = [
      sheet(0, 0, L, this.TH, (px, py, i, d) => this.hide(px, py, i, d, seed)),
      sheet(-0.5 * F, -0.12 * F, 0.72 * F, 1.13 * F, flipper(false, 0)),
      sheet(-0.5 * F, -0.12 * F, 0.72 * F, 1.13 * F, flipper(true, 0)),
      sheet(WRIST * L - 1.1 * K, -1.03 * K, 1.17 * K, 2.06 * K, fluke(false)),
      sheet(WRIST * L - 1.1 * K, -1.03 * K, 1.17 * K, 2.06 * K, fluke(true)),
      // the small hooked fin on its back, its base along x
      sheet(-0.05 * L, -0.012 * L, 0.09 * L, 0.045 * L, (px, py, i, d) => {
        const x = px / L, h = py / L / 0.03;
        if (h > 1 || x > 0.034 - 0.052 * Math.max(0, h) ** 0.8 || x < -0.024 - 0.008 * Math.max(0, h) + 0.012 * Math.sin(Math.PI * clamp(h, 0, 1))) return;
        ink(d, i, h > 0.86 ? 3.6 : 2.2 - h * 0.6, px | 0, py | 0);
      }),
      // the other flipper
      sheet(-0.5 * F, -0.12 * F, 0.72 * F, 1.13 * F, flipper(false, 1)),
      sheet(-0.5 * F, -0.12 * F, 0.72 * F, 1.13 * F, flipper(true, 1)),
    ];
  }

  /** one point of the unrolled skin */
  private hide(px: number, py: number, i: number, d: Uint8ClampedArray, seed: number) {
    const L = this.len, u = px / L - 0.5, look = this.look;
    // s: around the body from the middle of the back, signed; a: the same on either side (0 = back, pi = belly)
    const s = py / this.TH * TAU - (py > this.TH / 2 ? TAU : 0), a = Math.abs(s), side = s < 0 ? 1 : 0;
    const girth = form(2, u) * L, n = around(px * 0.02, s, 5, seed), f = around(px * 0.11, s, 24, seed + 2);
    // the back and flanks: deep blue, mottled, a little lighter down the sides and toward the head
    let t = 2.1 + 0.95 * Math.sin(Math.min(a, 1.7)) + ((n - 0.5) * 1.7 + (f - 0.5) * 0.7) * look.mottle + smoothstep(0, 0.45, u) * 0.6 - smoothstep(-0.15, -0.45, u) * 0.8;
    if (a * girth < 2 && u < 0.28) t += 0.7;                                          // ridge of the spine
    const m = mouth(u), jaw = u > 0.26;
    // throat and belly: white, its edge broken into flecks, narrowing to nothing toward the tail
    const edge = m + (jaw ? 0 : smoothstep(0.02, -0.36, u + look.navel) * 1.45 + look.lop[side] * smoothstep(0.26, 0.12, u) * smoothstep(2.9, 2.2, a));
    const pale = smoothstep(jaw ? 0 : -0.16, jaw ? 0.1 : 0.2, a - edge + (jaw ? 0 : (f - 0.5) * 0.5));
    if (pale > 0) {
      let w = 6.9 - smoothstep(0.08, -0.35, u) * 2.6 - smoothstep(0.35, 0, a - edge) * 1.1 + (n - 0.5) * 0.8;
      // long pleats from the chin to the navel, each a pale fold beside a blue furrow
      const run = smoothstep(-0.1, -0.03, u + (hash2(Math.floor(a / look.pleat), 3 + side, seed) - 0.5) * 0.09);
      if (run > 0) {
        const fold = (a + (around(px * 0.012, s, 2, seed + 4) - 0.5) * 0.04) / look.pleat, k = fold - Math.floor(fold);
        if (k < 0.3) w -= 2.7 * run; else if (k < 0.45) w -= 1 * run;
      }
      t += (w - t) * pale;
    }
    if (jaw || u > 0.24) {                                                            // the mouth: a dark line, a lit lip
      const g = (a - m) * Math.max(girth, 8);
      if (Math.abs(g) < (1.4 + 0.0012 * L) * smoothstep(0.238, 0.27, u)) t = 0.4; else if (g < 0 && g > -6) t += 1.2; else if (g > 0 && g < 0.011 * L) t = g > 0.0085 * L ? 2.4 : 4.4;    // the lower lip, with its own fold
    }
    // knobs on the head
    if (u > 0.31 && a < m - 0.14) {
      const cx = 0.021 * L, ca = 0.3, gx = Math.floor(px / cx), ga = Math.floor(a / ca);
      const j = (k: number) => (hash2(gx + k, ga, seed + 60 + side) - 0.5) * 0.45;
      const ox = (px / cx - gx - 0.5 + j(0)) * cx, oy = (a / ca - ga - 0.5 + j(90)) * ca * girth, r = Math.hypot(ox, oy), R = 0.0035 * L + 1;
      if (hash2(gx, ga, seed + 7 + side) > 0.35) { if (r < R) t += ox > 0 ? 1.9 : 1.2; else if (r < R + 1.6) t -= 1; }
    }
    if (a * girth > 0.004 * L && a * girth < 0.0095 * L && Math.abs(u - 0.305 + a * 0.02) < 0.012) t = 0;       // blowholes
    // barnacles, in patches
    if (around(px * 0.025 + 70, s, 6, seed + 8) > look.crust && hash2(Math.floor(px / 3), Math.floor(py / 3), seed + 9) > 0.8) t += 1.8;
    for (const [su, sa, slant, long] of look.scars) {
      const du = u - su;
      if (Math.abs(du) < long && Math.abs((s - sa) * girth - du * slant * L) < 0.9 && a < 2.4) t += 1.5;
    }
    // the eye
    const ex = (u - EYE_U) * L, ey = (a - EYE_A) * girth, R = 0.0082 * L, r = Math.hypot(ex * 0.82, ey);
    if (r < R * 2.1) {
      if (r > R * 1.7) t = ey < 0 ? 4.6 : 1.2; else if (r > R) t = 2.2; else {
        const c: RGB = Math.hypot(ex - R * 0.25, ey + R * 0.35) < R * 0.3 ? [250, 252, 246] : r > R * 0.55 && ey > R * 0.1 ? [214, 152, 62] : [10, 14, 26];
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
        return;
      }
    }
    dither(this.ramp, d, i, t, px | 0, py | 0);
  }

  /** paints for at most `ms` (called every frame until it returns true: no hitch when the whale appears) */
  build(ms: number): boolean {
    if (this.ready) return true;
    const end = performance.now() + ms;
    for (const s of this.sheets) {
      const { width: w, height: h, data } = s.img;
      for (; s.row < h; s.row++) {
        if (performance.now() > end) return false;
        for (let x = 0; x < w; x++) s.paint(x + s.x + 0.5, s.row + s.y + 0.5, (s.row * w + x) * 4, data);
      }
      if (!s.cv.width) {
        s.cv.width = w; s.cv.height = h;
        s.cv.getContext('2d')!.putImageData(s.img, 0, 0);
      }
    }
    const all = this.sheets[0].cv, c = this.skin.getContext('2d')!, TH = this.TH, pad = Math.ceil(TH * 0.12);
    this.skin.width = all.width; this.skin.height = TH + pad;
    c.drawImage(all, 0, 0);
    c.drawImage(all, 0, 0, all.width, pad, 0, TH, all.width, pad);
    this.wrap.canvas.width = all.width; this.wrap.canvas.height = this.V;
    all.width = all.height = 0;
    this.ready = true;
    return true;
  }

  /** the half of the skin facing us, wrapped around a body lit from the top left of the screen */
  private turn(roll: number, h: number) {
    const c = this.wrap, { V, TH } = this, W = c.canvas.width, B = 4;
    c.globalCompositeOperation = 'source-over';
    for (let y = 0; y < V; y += B) {
      const a0 = Math.asin(clamp(y / V * 2 - 1, -1, 1)) - roll, a1 = Math.asin(clamp((y + B) / V * 2 - 1, -1, 1)) - roll;
      const r = ((a0 / TAU * TH) % TH + TH) % TH;
      c.drawImage(this.skin, 0, r, W, Math.max(1, (a1 - a0) / TAU * TH), 0, y, W, B);
    }
    const side = 0.6 * Math.sin(h) - 0.8 * Math.cos(h), g = c.createLinearGradient(0, 0, 0, V);
    for (let k = 0; k <= 12; k++) {
      const v = k / 6 - 1, l = 0.2 * side * v - 0.62 * v ** 6 - 0.12 * v * v;
      g.addColorStop(k / 12, l > 0 ? `rgba(190,232,246,${l.toFixed(3)})` : `rgba(6,16,44,${(-l).toFixed(3)})`);
    }
    c.fillStyle = g;
    c.fillRect(0, 0, W, V);
  }

  /** draws it at (x, y) on screen, heading along h. `ph`: its stroke; `bend`: curve of its path (1/px) */
  draw(c: CanvasRenderingContext2D, x: number, y: number, h: number, ph: number, roll: number, bend: number) {
    const L = this.len, cr = Math.cos(roll), sr = Math.sin(roll), ch = Math.cos(h), sh = Math.sin(h), vw = c.canvas.width, vh = c.canvas.height;
    this.turn(roll, h);
    // ---- the spine: each stroke runs down to the flukes. Seen from above it only shortens the tail; in profile it swings
    const DS = 2, N = Math.floor((U1 - U0) * L / DS), px = new Float32Array(N + 1), py = new Float32Array(N + 1), th = new Float32Array(N + 1), near = new Float32Array(N + 1);
    const mid = Math.round((0.12 - U0) * L / DS);
    px[mid] = 0.12 * L; near[mid] = 1;
    for (const dir of [1, -1]) {
      let X = 0.12 * L, Y = bend * X * X / 2, z = 0;
      py[mid] = Y;
      for (let i = mid; dir > 0 ? i < N : i > 0; i += dir) {
        const u = U0 * L + (i + dir / 2) * DS, q = clamp((0.12 * L - Math.max(u, HANG * L)) / (L * 0.6), 0, 1), f = clamp((u / L - 0.12) / 0.38, 0, 1);
        const s = (0.02 + 0.42 * q * q) * Math.sin(ph - q * 2.4) - 0.035 * f * Math.sin(ph + 0.6) + 0.13 * q;     // at rest, gently arched
        const along = Math.cos(s), side = Math.sin(s) * sr, b = bend * u, cb = Math.cos(b), sb = Math.sin(b);
        X += dir * DS * (along * cb - side * sb); Y += dir * DS * (along * sb + side * cb); z += dir * DS * Math.sin(s) * cr;
        px[i + dir] = X; py[i + dir] = Y; th[i + dir] = b + Math.atan2(side, along); near[i + dir] = 1 + z / L * 0.8;
      }
    }
    th[mid] = th[mid - 1];
    const at = (u: number) => clamp(Math.round((u - U0) * L / DS), 0, N);
    /** places a part: at spine point i, `off` px to its side, turned by `rot`, its own sideways axis squeezed by `sq` */
    const place = (i: number, off: number, rot: number, sq: number, sx = 1) => {
      const t = h + th[i], ct = Math.cos(t), st = Math.sin(t), n = near[i];
      const ox = x + px[i] * ch - py[i] * sh - st * off, oy = y + px[i] * sh + py[i] * ch + ct * off;
      const cq = Math.cos(rot), sq2 = Math.sin(rot);
      // rotation within the part's own plane, then the squeeze of that plane, then the body's direction
      const a = cq * sx, b = sq2 * sq, d = -sq2 * sx, e = cq * sq;
      c.setTransform(n * (ct * a - st * b), n * (st * a + ct * b), n * (ct * d - st * e), n * (st * d + ct * e), ox, oy);
    };
    const part = (s: Sheet) => c.drawImage(s.cv, s.x, s.y);
    /** never thinner than a fin seen edge-on */
    const thick = (k: number, min: number) => (k < 0 ? -1 : 1) * Math.sqrt(k * k + min * min);

    // ---- flukes, then whatever is on the far side
    const sx = 1 - 0.22 * Math.abs(cr) * (0.5 + 0.5 * Math.sin(ph - 2.4));
    // they have some thickness: a solid outline, which in profile closes into one thin blade (nothing can stick out of their
    // notch), under their skin, seen only as far as they face us
    const K = FLUKE * L, thin = Math.abs(sr) * 0.0045 * L;
    place(at(HANG), 0, 0, cr, sx);
    c.beginPath();
    for (const [side, edge, dir] of [[1, 1, 1], [1, 2, -1], [-1, 2, 1], [-1, 1, -1]]) for (let n = 0; n <= 14; n++) {
      const t = (dir > 0 ? n : 14 - n) / 14;
      c.lineTo(WRIST * L - (curve(FLUKES, edge, t) - (edge > 1 ? 0.02 : -0.01)) * K, side * t * K);
    }
    c.closePath();
    const tr = c.getTransform();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = c.strokeStyle = `rgb(${this.ramp[2].join()})`;
    c.fill();
    if (thin > 0.3) { c.lineWidth = thin * 2; c.lineJoin = 'round'; c.stroke(); }
    c.setTransform(tr);
    c.globalAlpha = smoothstep(0.05, 0.2, Math.abs(cr));
    if (c.globalAlpha > 0) part(this.sheets[cr > 0 ? 3 : 4]);
    c.globalAlpha = 1;
    const flip = (near: boolean) => {
      for (const side of [1, -1]) {
        const rx = side * form(2, 0.17) * L * 0.86, rz = -form(1, 0.17) * L * 0.36;       // the shoulder, across and up the body
        if ((-rx * sr + rz * cr > 0) !== near) continue;
        const drop = 0.5 + 0.2 * Math.sin(ph * 0.5 + side * 0.3), k = side * Math.cos(drop + side * roll);
        place(at(0.17), rx * cr + rz * sr, 0.16 * Math.sin(ph * 0.5 - 0.9 + side * 0.3) * 1, thick(k, 0.1));
        part(this.sheets[(k * side > 0 ? 1 : 2) + (side > 0 ? 0 : 5)]);
      }
    };
    const dorsal = () => { place(at(-0.17), form(0, -0.17) * L * 0.93 * sr, 0, thick(sr, 0.05)); part(this.sheets[5]); };
    flip(false);
    if (cr < 0) dorsal();
    // ---- the body, slice by slice (only those on screen)
    const w = this.wrap.canvas, V = this.V, x0 = Math.round((U0 + 0.5) * L);
    for (let i = 0; i < N; i++) {
      const u = U0 + (i + 0.5) * DS / L, T = form(0, u), B = form(1, u), S = form(2, u) * cr;
      // an oval section around its own middle, which sinks below the spine toward the snout
      const hw = Math.sqrt(S * S + ((T + B) / 2 * sr) ** 2) * L * near[i], mid = (T - B) / 2 * sr * L * near[i], up = hw - mid, dn = hw + mid;
      const sx = x + px[i] * ch - py[i] * sh, sy = y + px[i] * sh + py[i] * ch, R = hw + Math.abs(mid) + 6;
      if (up + dn < 0.5 || sx < -R || sy < -R || sx > vw + R || sy > vh + R) continue;
      const t = h + th[i], ct = Math.cos(t), st = Math.sin(t), k = i < N - 1 ? Math.hypot(px[i + 1] - px[i], py[i + 1] - py[i]) / DS : 1;
      c.setTransform(ct * k, st * k, -st, ct, sx, sy);
      // each slice runs a little under the next: no seam between them
      c.drawImage(w, x0 + i * DS, 0, Math.min(DS + 1.5, w.width - x0 - i * DS), V, 0, -up, DS + 1.5, up + dn);
    }
    if (cr >= 0) dorsal();
    flip(true);
    c.setTransform(1, 0, 0, 1, 0, 0);
  }
}
