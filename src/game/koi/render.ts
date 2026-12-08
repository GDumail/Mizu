import { diag } from '../../core/diag';
import { clamp, hash2, TAU, type RGB } from '../../core/math';
import { KoiBody, TAIL_LEN } from './body';
import { patternColor, type KoiGenome } from './genome';

export interface View { camX: number; camY: number; /** what rounding took off the camera's exact position */ subX?: number; subY?: number; ppu: number; w: number; h: number; /** on-screen zoom (art pixel size vs level 1) */ zoom?: number }

const NU = 96, NV = 25;
const texCache = new WeakMap<KoiGenome, Float32Array>();

/** Pre-computes the pattern in (u, v) space so per-pixel shading is a lookup. */
function patternTex(g: KoiGenome): Float32Array {
  let t = texCache.get(g);
  if (t) return t;
  t = new Float32Array(NU * NV * 3);
  for (let i = 0; i < NU; i++) {
    const u = i / (NU - 1);
    for (let j = 0; j < NV; j++) {
      const v = (j / (NV - 1)) * 2 - 1;
      const y = v * g.bodyWidth * profile(u);
      const c = patternColor(g, u, v, y);
      const k = (i * NV + j) * 3;
      t[k] = c[0]; t[k + 1] = c[1]; t[k + 2] = c[2];
    }
  }
  texCache.set(g, t);
  return t;
}

/** Top-down half width profile of a koi body (0..1). */
/**
 * Profile for a koi of a given aspect (< 1 = longer than the genome's proportions). The head keeps
 * its round, full shape over a distance tied to the body width, and only the trunk behind it gets
 * longer — so big koi have a big head instead of a pointed snout.
 */
export function profileA(u: number, aspect: number): number {
  if (aspect >= 0.999) return profile(u);
  const PEAK = 0.29; // where the original body reaches its full width
  const peak = PEAK * aspect;
  if (u <= peak) return profile((u / peak) * PEAK);
  // the trunk stays full for longer and only tapers on its last part (dragon-koi silhouette)
  const t = (u - peak) / (1 - peak);
  const e = 1 + (1 - aspect) * 1.4;
  return profile(PEAK + Math.pow(t, e) * (1 - PEAK));
}

export function profile(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  const p = Math.sin(Math.PI * Math.pow(u, 0.56));
  // slightly fuller shoulders, slim peduncle
  return Math.max(p, u > 0.8 ? 0.16 * (1 - (u - 0.8) * 1.5) : 0);
}

export class KoiSprite {
  constructor(why = 'npc') { diag.load('koiSprite', why); }
  canvas = document.createElement('canvas');
  ox = 0; oy = 0; w = 0; h = 0;
  private ctx = this.canvas.getContext('2d')!;
  private shadowCv = document.createElement('canvas');
  private sctx = this.shadowCv.getContext('2d')!;
  private shadowOk = false;
  private img: ImageData | null = null;
  private mask = new Uint8Array(0);
  /** where the koi and the camera were when it was last rasterized, and on which frame */
  at = { frame: -9, x: 0, y: 0, camX: 0, camY: 0, ppu: 0, vw: 0, vh: 0, ox: 0, oy: 0 };

  /**
   * Reuses the last picture for this frame, moved by how far the koi and the camera went, when it
   * was drawn on the previous frame from the same zoom (so a koi is never more than one frame old).
   */
  follow(frame: number, x: number, y: number, view: View): boolean {
    const a = this.at;
    if (a.frame !== frame - 1 || a.ppu !== view.ppu || a.vw !== view.w || a.vh !== view.h) return false;
    if (this.w) {
      this.ox = a.ox + Math.round(((x - a.x) - (view.camX - a.camX)) * view.ppu);
      this.oy = a.oy + Math.round(((y - a.y) - (view.camY - a.camY)) * view.ppu);
    }
    return true;
  }
  /** remembers this frame's rasterization (see `follow`) */
  mark(frame: number, x: number, y: number, view: View) {
    const a = this.at;
    a.frame = frame; a.x = x; a.y = y; a.camX = view.camX; a.camY = view.camY; a.ppu = view.ppu; a.vw = view.w; a.vh = view.h; a.ox = this.ox; a.oy = this.oy;
  }

  /**
   * The koi's shadow: its silhouette in dark water colour, made on the GPU from the sprite only
   * when it is asked for (a koi out of view or a spirit never needs one).
   */
  get shadow(): HTMLCanvasElement {
    if (!this.shadowOk) {
      this.shadowOk = true;
      const c = this.sctx, w = this.w, h = this.h;
      c.globalCompositeOperation = 'copy';
      c.drawImage(this.canvas, 0, 0, w, h, 0, 0, w, h);
      c.globalCompositeOperation = 'source-in';
      c.fillStyle = 'rgba(10,30,40,0.275)';
      c.fillRect(0, 0, w, h);
      c.globalCompositeOperation = 'source-over';
    }
    return this.shadowCv;
  }

  private litCv: HTMLCanvasElement | null = null;
  /**
   * The koi's silhouette filled with `paint` (a colour or a gradient in sprite coordinates): added
   * over the koi, it lights the koi up without any glow spilling around it.
   */
  lit(paint: string | CanvasGradient): HTMLCanvasElement {
    const cv = (this.litCv ??= document.createElement('canvas'));
    if (cv.width < this.w || cv.height < this.h) { cv.width = this.canvas.width; cv.height = this.canvas.height; }
    const c = cv.getContext('2d')!, w = this.w, h = this.h;
    c.globalCompositeOperation = 'copy';
    c.drawImage(this.canvas, 0, 0, w, h, 0, 0, w, h);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = paint;
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'source-over';
    return cv;
  }
  /** a 2D context to build gradients for `lit` */
  get gctx() { return this.ctx; }

  /** raw RGBA buffer of the last rasterized frame (stride = pixels.width) */
  get pixels() { return this.img; }

  ensure(w: number, h: number) {
    if (!this.img || this.img.width < w || this.img.height < h) {
      const W = Math.max(w, (this.img?.width ?? 0)), H = Math.max(h, (this.img?.height ?? 0));
      this.canvas.width = this.shadowCv.width = W;
      this.canvas.height = this.shadowCv.height = H;
      this.img = this.ctx.createImageData(W, H);
      this.mask = new Uint8Array(W * H);
    }
    this.w = w; this.h = h;
    return { img: this.img!, mask: this.mask };
  }
  commit() {
    this.ctx.putImageData(this.img!, 0, 0, 0, 0, this.w, this.h);
    this.shadowOk = false;
  }
}

export interface KoiLook {
  water: RGB;       // water color used for depth tint
  depthTint: number;
  light: number;    // global brightness multiplier (day / night)
  time: number;
}

// lookup tables for the curves shaded on every pixel (each was two powers and a sine per pixel)
const LUT_N = 2048;
const lutOf = (f: (x: number) => number) => Float32Array.from({ length: LUT_N + 2 }, (_, i) => f(Math.min(i / LUT_N, 1 - 1e-9)));
/** f(x) for x in [0, 1], interpolated in its table */
function lut(t: Float32Array, x: number): number {
  const p = (x < 0 ? 0 : x > 1 ? 1 : x) * LUT_N, i = p | 0;
  return t[i] + (t[i + 1] - t[i]) * (p - i);
}
const profLuts = new Map<number, Float32Array>();
/** the body profile of this aspect, as a table */
function profLut(aspect: number): Float32Array {
  let t = profLuts.get(aspect);
  if (!t) {
    if (profLuts.size > 64) { profLuts.clear(); diag.load('cache', 'clear', { name: 'profLuts' }); }
    t = lutOf(u => profileA(u, aspect));
    profLuts.set(aspect, t);
  }
  return t;
}
/** a fin's width along it, and the tail fan's widening */
const FIN_LUT = lutOf(t => Math.sin(Math.PI * Math.pow(t, 0.55)));
const FAN_LUT = lutOf(t => Math.pow(t, 0.85));

const segBuf = new Float32Array(32 * 8);
// per row: the columns worth shading, and the spine segments close enough to matter
let rowX0 = new Int32Array(0), rowX1 = new Int32Array(0);
const cand = new Int32Array(32);
// per candidate segment: the columns it can reach on this row; merged spans of the row
const cLo = new Float64Array(32), cHi = new Float64Array(32), cTail = new Uint8Array(32);
const spanA = new Int32Array(48), spanB = new Int32Array(48);
const finBox = new Float64Array(64), finQuad = new Float64Array(128);

/** the columns where a horizontal line (y) crosses a convex quad (8 numbers from `o`), widened by 1.5 */
function quadSpan(q: Float64Array, o: number, y: number, out: Float64Array) {
  let lo = 1e9, hi = -1e9;
  for (let e = 0; e < 4; e++) {
    const x0 = q[o + e * 2], y0 = q[o + e * 2 + 1], x1 = q[o + ((e + 1) & 3) * 2], y1 = q[o + ((e + 1) & 3) * 2 + 1];
    // the part of this edge within a pixel of the line counts (rows are a pixel tall)
    const ya = Math.min(y0, y1), yb = Math.max(y0, y1);
    if (y < ya - 1 || y > yb + 1) continue;
    let xa: number, xb: number;
    if (yb - ya < 1e-6) { xa = x0; xb = x1; }
    else {
      const ta = Math.max(0, Math.min(1, (y - 1 - y0) / (y1 - y0))), tb = Math.max(0, Math.min(1, (y + 1 - y0) / (y1 - y0)));
      xa = x0 + (x1 - x0) * ta; xb = x0 + (x1 - x0) * tb;
    }
    lo = Math.min(lo, xa, xb); hi = Math.max(hi, xa, xb);
  }
  out[0] = lo - 1.5; out[1] = hi + 1.5;
}
const qs = new Float64Array(2);

export function rasterizeKoi(sp: KoiSprite, b: KoiBody, g: KoiGenome, view: View, look: KoiLook, scale = 1) {
  const n = b.rx.length;
  const ppu = view.ppu;
  const Lpx = b.length * ppu;
  const sx = (i: number) => (b.rx[i] - view.camX) * ppu + view.w / 2;
  const sy = (i: number) => (b.ry[i] - view.camY) * ppu + view.h / 2;

  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (let i = 0; i < n; i++) {
    const x = sx(i), y = sy(i);
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const margin = Lpx * (0.2 + 0.2 * g.finLength) + 3;
  const ox = Math.floor(minX - margin), oy = Math.floor(minY - margin);
  const w = Math.ceil(maxX + margin) - ox, h = Math.ceil(maxY + margin) - oy;
  if (ox > view.w || oy > view.h || ox + w < 0 || oy + h < 0 || w > 2000 || h > 2000) { sp.w = 0; return; }
  sp.ox = ox; sp.oy = oy;
  const { img, mask } = sp.ensure(w, h);
  const data = img.data, IW = img.width;

  // segments in sprite-local pixel space
  const ns = n - 1;
  for (let i = 0; i < ns; i++) {
    const ax = sx(i) - ox, ay = sy(i) - oy, bx = sx(i + 1) - ox, by = sy(i + 1) - oy;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-6;
    const k = i * 8;
    segBuf[k] = ax; segBuf[k + 1] = ay; segBuf[k + 2] = dx; segBuf[k + 3] = dy;
    segBuf[k + 4] = l2; segBuf[k + 5] = b.uAt(i); segBuf[k + 6] = b.uAt(i + 1); segBuf[k + 7] = 1 / Math.sqrt(l2);
  }

  // fins: pectoral (u .22) and pelvic (u .5)
  const fins: number[] = [];
  const addFin = (u: number, len: number, wid: number, spread: number, flap: number) => {
    const fi = Math.round(u * 13);
    const ax = sx(fi) - ox, ay = sy(fi) - oy;
    const tx = sx(fi) - sx(fi + 1), ty = sy(fi) - sy(fi + 1);
    const tl = Math.hypot(tx, ty) || 1;
    const back = Math.atan2(-ty / tl, -tx / tl);
    const hw = profileA(u, b.aspect) * g.bodyWidth * Lpx * b.aspect * 0.8;
    for (const side of [-1, 1]) {
      const nx = -ty / tl * side, ny = tx / tl * side;
      const ang = back - side * (spread + flap); // symmetric outward flap
      fins.push(ax + nx * hw, ay + ny * hw, Math.cos(ang), Math.sin(ang), len, wid);
    }
  };
  const fl = g.finLength;
  // fins follow the body's width more than its length, so long slim koi keep elegant fins
  const asp = b.aspect;
  const fs = 0.35 + 0.65 * asp;
  addFin(0.22 * (0.3 + 0.7 * asp), Lpx * 0.19 * fl * fs, Lpx * 0.062 * Math.sqrt(fl) * fs, 1.0, 0.32 * Math.sin(b.finPhase));
  addFin(0.5, Lpx * 0.085 * fl * fs, Lpx * 0.032 * Math.sqrt(fl) * fs, 0.75, 0.15 * Math.sin(b.finPhase + 1.3));
  // long koi grow an extra pair of small fins further back (anal fins)
  if (asp < 0.8) {
    const k = (0.8 - asp) / 0.4;
    addFin(0.7, Lpx * 0.07 * fl * fs * Math.min(1, k + 0.4), Lpx * 0.026 * Math.sqrt(fl) * fs, 0.6, 0.12 * Math.sin(b.finPhase + 2.4));
  }
  const tex = patternTex(g), prof = profLut(asp);
  const halfMax = g.bodyWidth * Lpx * asp;
  const light = look.light;
  const tint = clamp(look.depthTint, 0, 0.9);
  const wr = look.water[0], wg = look.water[1], wb = look.water[2];
  const sheenPos = Math.sin(b.heading * 1.7 + look.time * 0.6) * 0.55;
  const fc = g.finColor, fe = g.finEdge ?? g.finColor;
  const tailW = Lpx * (0.05 + 0.03 * fl) * (0.4 + 0.6 * asp);
  const tailFan = Lpx * 0.16 * Math.sqrt(fl) * scale * (0.45 + 0.55 * asp);
  const fx = !!(g.prism || g.animHue);

  // A big koi's box is mostly empty water. The body and the tail fan are never further than
  // `reach` from the spine; the fins stay inside their own small boxes. So each row only shades
  // the columns near the spine (testing only the segments that can reach them) and those inside a
  // fin's box, and clears the rest at once. Same pixels, far less work.
  // the body is drawn within `bodyR` of the spine, the tail fan within `tailR` of the tail's segments
  const bodyR = halfMax + 2, bodyR2 = bodyR * bodyR;
  const tailR = Math.max(bodyR, (tailW * 0.4 + tailFan) * 1.15 + 2), tailR2 = tailR * tailR;
  const nf = fins.length / 6;
  // each fin lies inside a slanted rectangle (its length along its direction, its width across):
  // its 4 corners, and the rows it spans
  for (let f = 0; f < nf; f++) {
    const o = f * 6, bx = fins[o], by = fins[o + 1], cx = fins[o + 2], cy = fins[o + 3], L = fins[o + 4], W = fins[o + 5] + 1;
    const nx = -cy * W, ny = cx * W, ex = bx + cx * L, ey = by + cy * L, q = f * 8;
    finQuad[q] = bx + nx; finQuad[q + 1] = by + ny; finQuad[q + 2] = ex + nx; finQuad[q + 3] = ey + ny;
    finQuad[q + 4] = ex - nx; finQuad[q + 5] = ey - ny; finQuad[q + 6] = bx - nx; finQuad[q + 7] = by - ny;
    finBox[f * 4 + 1] = Math.min(by + ny, ey + ny, ey - ny, by - ny) - 1;
    finBox[f * 4 + 3] = Math.max(by + ny, ey + ny, ey - ny, by - ny) + 1;
  }
  if (rowX0.length < h) { rowX0 = new Int32Array(h * 2); rowX1 = new Int32Array(h * 2); }

  for (let py = 0; py < h; py++) {
    const qy = py + 0.5;
    // the segments that can reach this row, and the columns each can reach: only the part of a
    // segment within `reach` of the row (vertically) matters, widened by `reach` on both sides
    let nc = 0;
    for (let s = 0; s < ns; s++) {
      const k = s * 8, ax = segBuf[k], ay = segBuf[k + 1], dx = segBuf[k + 2], dy = segBuf[k + 3];
      const tail = segBuf[k + 6] > 0.86, reach = tail ? tailR : bodyR;
      if (qy < Math.min(ay, ay + dy) - reach || qy > Math.max(ay, ay + dy) + reach) continue;
      let t0 = 0, t1 = 1;
      if (Math.abs(dy) > 1e-6) {
        let a = (qy - reach - ay) / dy, b = (qy + reach - ay) / dy;
        if (a > b) { const tmp = a; a = b; b = tmp; }
        t0 = a < 0 ? 0 : a; t1 = b > 1 ? 1 : b;
      }
      const xa = ax + dx * t0, xb = ax + dx * t1;
      cLo[nc] = Math.min(xa, xb) - reach; cHi[nc] = Math.max(xa, xb) + reach;
      cTail[nc] = tail ? 1 : 0;
      cand[nc++] = s;
    }
    // merge those column ranges, and the fins' boxes crossing this row, into a few spans (sorted,
    // clipped to the sprite)
    let nsp = 0;
    for (let c = 0; c < nc + nf; c++) {
      let lo: number, hi: number;
      if (c < nc) { lo = Math.max(0, Math.floor(cLo[c])); hi = Math.min(w, Math.ceil(cHi[c]) + 1); }
      else {
        const f = c - nc, o = f * 4;
        if (qy < finBox[o + 1] || qy > finBox[o + 3]) continue;
        quadSpan(finQuad, f * 8, qy, qs);
        if (qs[1] < qs[0]) continue;
        lo = Math.max(0, Math.floor(qs[0])); hi = Math.min(w, Math.ceil(qs[1]) + 1);
      }
      if (hi <= lo) continue;
      // insert sorted by start, merging overlaps
      let j = nsp;
      while (j > 0 && spanA[j - 1] > lo) { spanA[j] = spanA[j - 1]; spanB[j] = spanB[j - 1]; j--; }
      spanA[j] = lo; spanB[j] = hi; nsp++;
    }
    let m2 = 0;
    for (let j = 0; j < nsp; j++) {
      if (m2 && spanA[j] <= spanB[m2 - 1]) { if (spanB[j] > spanB[m2 - 1]) spanB[m2 - 1] = spanB[j]; }
      else { spanA[m2] = spanA[j]; spanB[m2] = spanB[j]; m2++; }
    }
    nsp = m2;
    const row = py * IW;
    rowX0[py] = nsp ? spanA[0] : w; rowX1[py] = nsp ? spanB[nsp - 1] : w;
    // clear what lies outside the spans at once
    let cl = 0;
    for (let j = 0; j <= nsp; j++) {
      const ce = j < nsp ? spanA[j] : w;
      if (ce > cl) { mask.fill(0, row + cl, row + ce); data.fill(0, (row + cl) * 4, (row + ce) * 4); }
      if (j < nsp) cl = spanB[j];
    }
    for (let j = 0; j < nsp; j++) for (let px = spanA[j], x1 = spanB[j]; px < x1; px++) {
      const idx = row + px;
      const p4 = idx * 4;
      const qx = px + 0.5;
      // nearest spine segment
      let best = 1e9, bu = 0, bd = 0, bt = 0;
      for (let c = 0; c < nc; c++) {
        if (qx < cLo[c] || qx > cHi[c]) continue; // too far from this segment to matter
        const k = cand[c] * 8;
        const rx = qx - segBuf[k], ry = qy - segBuf[k + 1];
        let t = (rx * segBuf[k + 2] + ry * segBuf[k + 3]) / segBuf[k + 4];
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = rx - segBuf[k + 2] * t, ey = ry - segBuf[k + 3] * t;
        const d2 = ex * ex + ey * ey;
        if (d2 < best) {
          best = d2; bt = cTail[c];
          bu = segBuf[k + 5] + (segBuf[k + 6] - segBuf[k + 5]) * t;
          bd = (segBuf[k + 2] * ry - segBuf[k + 3] * rx) * segBuf[k + 7];
        }
      }
      // in the tail fan's margin, out of the body's: a body segment skipped above could still be
      // the nearest one, so check them all (only these few pixels)
      if (bt && best > bodyR2) {
        for (let s = 0; s < ns; s++) {
          const k = s * 8;
          const rx = qx - segBuf[k], ry = qy - segBuf[k + 1];
          let t = (rx * segBuf[k + 2] + ry * segBuf[k + 3]) / segBuf[k + 4];
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = rx - segBuf[k + 2] * t, ey = ry - segBuf[k + 3] * t;
          const d2 = ex * ex + ey * ey;
          if (d2 < best) {
            best = d2;
            bu = segBuf[k + 5] + (segBuf[k + 6] - segBuf[k + 5]) * t;
            bd = (segBuf[k + 2] * ry - segBuf[k + 3] * rx) * segBuf[k + 7];
          }
        }
      }
      // out of reach of the body and the tail (only a fin may be there)
      const dist = best <= tailR2 ? Math.sqrt(best) : 1e9;
      let r = 0, gg = 0, bb = 0, a = 0, m = 0;

      // the body's outline is only worth computing where the body could be
      const hw = dist <= halfMax && bu > 0 && bu < 1 ? lut(prof, bu) * halfMax : 0;
      if (bu < 1 && dist <= hw) {
        // ---------- body ----------
        const v = clamp(bd / hw, -1, 1);
        const iu = Math.min(NU - 1, (bu * (NU - 1) + 0.5) | 0);
        const iv = Math.min(NV - 1, (((v + 1) * 0.5) * (NV - 1) + 0.5) | 0);
        const k = (iu * NV + iv) * 3;
        r = tex[k]; gg = tex[k + 1]; bb = tex[k + 2];
        const av = Math.abs(v);
        let l = 0.7 + 0.36 * Math.sqrt(1 - av * av);
        if (av < 0.22 && bu > 0.16 && bu < 0.72) l += 0.05;
        if (g.metallic > 0 && Math.abs(v - sheenPos) < 0.2) l += 0.28 * g.metallic;
        // gin-rin: individual scales catch the light and twinkle
        const sh = g.shine ?? 0;
        // gin-rin: each scale has its own slow glint that rises and fades smoothly (no snapping)
        if (g.ginrin && bu > 0.14 && bu < 0.86) {
          const hsc = hash2((bu * 44) | 0, ((v + 1) * 4) | 0, g.seed % 97);
          const glint = Math.sin(look.time * (0.9 + hsc * 0.8 + sh * 0.6) + hsc * 40);
          if (glint > 0.82 - sh * 0.12) l += (glint - (0.82 - sh * 0.12)) * (1.6 + sh);
        }
        if (sh) l *= 1 + 0.12 * sh;
        l = Math.round(l * 7) / 7; // pixel-art light bands
        if (fx) { const c = colorFx(g, r, gg, bb, bu, bd / Lpx, look.time); r = c[0]; gg = c[1]; bb = c[2]; }
        // eyes
        if (bu > 0.055 * asp && bu < 0.105 * asp && av > 0.55 && av < 0.92) { r = g.eye[0]; gg = g.eye[1]; bb = g.eye[2]; l = 1; }
        r *= l; gg *= l; bb *= l;
        a = 255; m = 2;
      } else {
        // ---------- tail fin ----------
        if (dist < 1e9 && bu > 0.86) {
          const ut = clamp((bu - 0.86) / (TAIL_LEN + 0.14), 0, 1);
          let fw = tailW * 0.4 + tailFan * lut(FAN_LUT, ut);
          // forked caudal fin: notch grows near the tip
          const notch = ut > 0.62 ? (ut - 0.62) * tailFan * 1.7 : 0;
          const ad = Math.abs(bd);
          if (bu >= 1 + TAIL_LEN - 0.001) fw *= 0.0; // nothing beyond tip
          if (ad <= fw && ad >= notch) {
            const edge = ad / Math.max(fw, 0.01);
            const ray = ((ad / Math.max(Lpx * 0.03, 1)) | 0) % 2;
            const c = edge > 0.72 || ut > 0.85 ? fe : fc;
            r = c[0]; gg = c[1]; bb = c[2];
            if (fx) { const q = colorFx(g, r, gg, bb, bu, bd / Lpx, look.time); r = q[0]; gg = q[1]; bb = q[2]; }
            a = (130 + ray * 30 + ut * 30) | 0; m = 1;
          }
        }
        // ---------- pectoral / pelvic fins ----------
        if (m === 0) {
          for (let f = 0; f < fins.length; f += 6) {
            const lx = qx - fins[f], ly = qy - fins[f + 1];
            const ax = lx * fins[f + 2] + ly * fins[f + 3];
            const ay = -lx * fins[f + 3] + ly * fins[f + 2];
            const flen = fins[f + 4];
            if (ax > 0 && ax < flen) {
              const tt = ax / flen;
              const fwid = fins[f + 5] * lut(FIN_LUT, tt);
              if (Math.abs(ay) < fwid) {
                const c = tt > 0.7 ? fe : fc;
                r = c[0]; gg = c[1]; bb = c[2];
                if (fx) { const q = colorFx(g, r, gg, bb, 0.3 + tt * 0.2, ay / Lpx, look.time); r = q[0]; gg = q[1]; bb = q[2]; }
                a = (120 + 60 * (1 - tt)) | 0; m = 1;
                break;
              }
            }
          }
        }
      }
      mask[idx] = m;
      if (m) {
        // depth tint + global light
        r = (r + (wr - r) * tint) * light; gg = (gg + (wg - gg) * tint) * light; bb = (bb + (wb - bb) * tint) * light;
        data[p4] = r; data[p4 + 1] = gg; data[p4 + 2] = bb; data[p4 + 3] = a;
      } else {
        data[p4 + 3] = 0;
      }
    }
  }

  // outline pass: soft dark rim around the body only (body pixels only exist inside the shaded spans)
  for (let py = 1; py < h - 1; py++) {
    const e0 = Math.max(1, rowX0[py] - 1), e1 = Math.min(w - 1, rowX1[py] + 1);
    for (let px = e0; px < e1; px++) {
      const idx = py * IW + px;
      if (mask[idx] === 2) continue;
      if (mask[idx - 1] === 2 || mask[idx + 1] === 2 || mask[idx - IW] === 2 || mask[idx + IW] === 2) {
        const p4 = idx * 4;
        const nb = mask[idx - 1] === 2 ? idx - 1 : mask[idx + 1] === 2 ? idx + 1 : mask[idx - IW] === 2 ? idx - IW : idx + IW;
        const n4 = nb * 4;
        data[p4] = data[n4] * 0.42; data[p4 + 1] = data[n4 + 1] * 0.45; data[p4 + 2] = data[n4 + 2] * 0.5;
        data[p4 + 3] = 215;
      }
    }
  }
  // legendary and mythic koi: an opaque pastel rainbow outline drifting along the body (two
  // pixels and a little more saturated for mythics, one pixel and softer for legendaries)
  if (g.animHue) {
    const mythic = (g.shine ?? 0) > 0, rings = mythic ? 2 : 1;
    const sat = mythic ? 0.5 : 0.36, val = 255;
    // the body's axis, head to tail, to run the colours along it
    const hx = segBuf[0], hy = segBuf[1], k = (ns - 1) * 8;
    const ax = segBuf[k] + segBuf[k + 2] - hx, ay = segBuf[k + 1] + segBuf[k + 3] - hy, al = 1 / (ax * ax + ay * ay || 1);
    const shift = look.time * g.animHue * 2.5;
    const lt = light, ti = tint * 0.5;
    for (let ring = 0; ring < rings; ring++) {
      // ring 0 hugs the koi (body, fins and tail: mask 1 or 2), ring 1 hugs ring 0 (mask 3)
      const mark = 3 + ring;
      for (let py = 1; py < h - 1; py++) {
        const e0 = Math.max(1, Math.min(rowX0[py - 1], rowX0[py], rowX0[py + 1]) - 1 - ring);
        const e1 = Math.min(w - 1, Math.max(rowX1[py - 1], rowX1[py], rowX1[py + 1]) + 1 + ring);
        for (let px = e0; px < e1; px++) {
          const idx = py * IW + px;
          if (mask[idx]) continue;
          const l = mask[idx - 1], r = mask[idx + 1], u = mask[idx - IW], d = mask[idx + IW];
          const near = ring === 0 ? (l === 1 || l === 2 || r === 1 || r === 2 || u === 1 || u === 2 || d === 1 || d === 2) : (l === 3 || r === 3 || u === 3 || d === 3);
          if (!near) continue;
          mask[idx] = mark;
          const hu = ((((px + 0.5 - hx) * ax + (py + 0.5 - hy) * ay) * al * 1.4 + shift) % 1 + 1) % 1;
          hsv(hu, sat, val);
          const p4 = idx * 4;
          data[p4] = (hsvOut[0] + (wr - hsvOut[0]) * ti) * lt; data[p4 + 1] = (hsvOut[1] + (wg - hsvOut[1]) * ti) * lt; data[p4 + 2] = (hsvOut[2] + (wb - hsvOut[2]) * ti) * lt;
          data[p4 + 3] = 255;
        }
      }
    }
  }
  sp.commit();
}

const hsvOut: RGB = [0, 0, 0];
/** hue (0..1), saturation, value (0..255) to RGB, into `hsvOut` */
function hsv(h: number, s: number, v: number) {
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
  switch (i % 6) {
    case 0: hsvOut[0] = v; hsvOut[1] = t; hsvOut[2] = p; break;
    case 1: hsvOut[0] = q; hsvOut[1] = v; hsvOut[2] = p; break;
    case 2: hsvOut[0] = p; hsvOut[1] = v; hsvOut[2] = t; break;
    case 3: hsvOut[0] = p; hsvOut[1] = q; hsvOut[2] = v; break;
    case 4: hsvOut[0] = t; hsvOut[1] = p; hsvOut[2] = v; break;
    default: hsvOut[0] = v; hsvOut[1] = p; hsvOut[2] = q;
  }
}

const fxOut: RGB = [0, 0, 0];

/** Is this body point inside the mythic's rainbow motif? (u: 0 head → 1 tail, y: lateral in body lengths) */
function inPrism(g: KoiGenome, shapes: number, u: number, y: number): boolean {
  const f = g.prismFreq ?? 1, w = g.prismWidth ?? 0.45, sd = g.prismSeed ?? 0;
  if (shapes & 1) { // diagonal bands
    const d = (u * 7 * f + y * 18 * f + sd * 0.001) % 1;
    if ((d + 1) % 1 < w) return true;
  }
  if (shapes & 2) { // chevrons pointing to the head (V shapes along the back)
    const d = (u * 6 * f - Math.abs(y) * 22 * f + 10) % 1;
    if (d < w * 0.9) return true;
  }
  if (shapes & 4) { // round spots
    const cu = u * 9 * f, cy = y * 30 * f;
    const iu = Math.floor(cu), iy = Math.floor(cy);
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const hu = iu + ox, hy = iy + oy;
      if (hash2(hu, hy, sd) > 0.55) continue;
      const px = hu + 0.25 + 0.5 * hash2(hu, hy, sd + 1), py = hy + 0.25 + 0.5 * hash2(hu, hy, sd + 2);
      const rad = 0.28 + 0.3 * hash2(hu, hy, sd + 3) * (0.6 + w);
      if ((cu - px) ** 2 + (cy - py) ** 2 < rad * rad) return true;
    }
  }
  if (shapes & 8) { // concentric rings around a point on the back
    const ru = 0.3 + (sd % 40) / 100;
    const d = Math.hypot((u - ru) * 1, y * 2.4) * 10 * f;
    if (d % 1 < w * 0.8) return true;
  }
  return false;
}

/** Animated color effects for legendary (hue drift) and mythic (prism) koi. */
function colorFx(g: KoiGenome, r: number, gg: number, bb: number, u: number, y: number, time: number): RGB {
  if (g.prism) {
    const L = (r + gg + bb) / 765;
    const shapes = g.prismShapes ?? 16;
    if (!(shapes & 16) && !inPrism(g, shapes, u, y)) {
      // outside the motif: the koi's own base colour, keeping the body shading
      const base = g.prismBase ?? [246, 243, 250];
      const k = 0.55 + 0.55 * L;
      fxOut[0] = base[0] * k; fxOut[1] = base[1] * k; fxOut[2] = base[2] * k;
      return fxOut;
    }
    const h = (((u * 1.1 + y * 2 + time * 0.12) % 1) + 1) % 1;
    const i = Math.floor(h * 6), f = h * 6 - i;
    // full-prism bodies stay pastel; motifs are vivid so they read clearly over the base colour
    const motif = !(shapes & 16);
    const s = motif ? 0.82 : 0.5, p = 1 - s, q = 1 - s * f, t = 1 - s * (1 - f);
    const k = 255 * (motif ? 0.55 + 0.5 * L : 0.42 + 0.68 * L);
    // hue sextant (written straight into the shared output: no arrays allocated per pixel)
    let cr: number, cg: number, cb: number;
    switch (i % 6) {
      case 0: cr = 1; cg = t; cb = p; break;
      case 1: cr = q; cg = 1; cb = p; break;
      case 2: cr = p; cg = 1; cb = t; break;
      case 3: cr = p; cg = q; cb = 1; break;
      case 4: cr = t; cg = p; cb = 1; break;
      default: cr = 1; cg = p; cb = q;
    }
    fxOut[0] = cr * k; fxOut[1] = cg * k; fxOut[2] = cb * k;
    return fxOut;
  }
  const a = time * (g.animHue ?? 0) * TAU + u * 2.2;
  const c = Math.cos(a), s = Math.sin(a);
  fxOut[0] = r * (0.299 + 0.701 * c + 0.168 * s) + gg * (0.587 - 0.587 * c + 0.33 * s) + bb * (0.114 - 0.114 * c - 0.497 * s);
  fxOut[1] = r * (0.299 - 0.299 * c - 0.328 * s) + gg * (0.587 + 0.413 * c + 0.035 * s) + bb * (0.114 - 0.114 * c + 0.292 * s);
  fxOut[2] = r * (0.299 - 0.3 * c + 1.25 * s) + gg * (0.587 - 0.588 * c - 1.05 * s) + bb * (0.114 + 0.886 * c - 0.203 * s);
  return fxOut;
}
