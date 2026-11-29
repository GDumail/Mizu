import { hash2, vnoise } from '../../core/math';
import type { View } from '../koi/render';

/** 0: sunken torii, 1: stone buddha, 2: temple bell */
export type SecretKind = 0 | 1 | 2;
export interface Secret { id: string; x: number; y: number; kind: SecretKind }

const CELL = 1700;
/** a hidden place of the pond (rare: one in about three big cells, never at home) */
export function secretAt(hx: number, hy: number): Secret | null {
  if (hash2(hx, hy, 900) > 0.36 || (Math.abs(hx) <= 0 && Math.abs(hy) <= 0)) return null;
  return {
    id: hx + ',' + hy,
    x: (hx + 0.25 + 0.5 * hash2(hx, hy, 901)) * CELL, y: (hy + 0.25 + 0.5 * hash2(hx, hy, 902)) * CELL,
    kind: Math.floor(hash2(hx, hy, 903) * 3) as SecretKind,
  };
}

/** the secret places within reach of the view */
export function secretsNear(x: number, y: number, r: number): Secret[] {
  const out: Secret[] = [];
  const c0 = Math.floor((x - r) / CELL), c1 = Math.floor((x + r) / CELL), r0 = Math.floor((y - r) / CELL), r1 = Math.floor((y + r) / CELL);
  for (let hy = r0; hy <= r1; hy++) for (let hx = c0; hx <= c1; hx++) {
    const s = secretAt(hx, hy);
    if (s && Math.abs(s.x - x) < r && Math.abs(s.y - y) < r) out.push(s);
  }
  return out;
}

type RGB3 = [number, number, number];

/**
 * Pixel-art sprites of the secret places, seen from above, softened by algae:
 * - the torii: the black-capped crossbeam with upturned ends, the red tie beam, the two pillars;
 * - the stone buddha: seated on a lotus pedestal, curled hair, folded hands in the lap;
 * - the temple bell: verdigris bronze, rings and bands of bosses, the dragon crown on top.
 */
export class Places {
  private sprites = new Map<SecretKind, HTMLCanvasElement>();

  private sprite(kind: SecretKind): HTMLCanvasElement {
    let cv = this.sprites.get(kind);
    if (cv) return cv;
    const S = 64, c = S / 2;
    cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(S, S);
    const put = (x: number, y: number, col: RGB3, l = 1, a = 255) => {
      if (x < 0 || y < 0 || x >= S || y >= S) return;
      const algae = vnoise(x / 3, y / 3, 910 + kind) > 0.7 ? 0.82 : 1;
      const i = (y * S + x) * 4;
      img.data[i] = Math.min(255, col[0] * l * algae); img.data[i + 1] = Math.min(255, col[1] * l * (algae < 1 ? 1.05 : 1)); img.data[i + 2] = Math.min(255, col[2] * l * algae); img.data[i + 3] = a;
    };
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x + 0.5 - c, v = y + 0.5 - c, d = Math.hypot(u, v);
      const lit = 1.06 - (u + v) / S * 0.5;
      if (kind === 0) {
        // shadow under the whole gate
        const beamY = v + 6 - (Math.abs(u) / 22) ** 2 * 3;                     // the crossbeam curves up at the ends
        if (Math.abs(u) <= 24 && beamY > -3 && beamY < 3) { put(x, y, beamY < -1 ? [36, 32, 34] : [196, 58, 44], lit * (beamY > 2 ? 0.7 : 1)); continue; }
        if (Math.abs(u) <= 19 && v > 2 && v < 5) { put(x, y, [186, 54, 42], lit * (v > 4 ? 0.75 : 1)); continue; }
        if (Math.abs(Math.abs(u) - 14) ** 2 + (v - 1) ** 2 < 10) { put(x, y, [176, 50, 40], lit * (Math.hypot(Math.abs(u) - 14, v - 1) > 2.2 ? 0.65 : 1.05)); continue; }
        if (Math.abs(u) <= 26 && v > -4 && v < 8) put(x, y, [10, 28, 30], 1, 70);
      } else if (kind === 1) {
        const petals = 17 + 1.6 * Math.cos(Math.atan2(v, u) * 12);
        if (d < 8) {                                                              // head with curls
          const curl = (Math.round(u) + Math.round(v)) % 2 === 0 && d < 6.5;
          put(x, y, [196, 194, 182], lit * (curl ? 0.86 : 1.05) * (d > 7 ? 0.7 : 1));
          if (d < 1.2) put(x, y, [120, 118, 110], 1);
          continue;
        }
        const body = (u / 15) ** 2 + ((v - 3) / 12) ** 2 < 1;
        if (body) {
          const hands = (u / 5) ** 2 + ((v - 8) / 3) ** 2 < 1;
          put(x, y, [188, 186, 174], lit * (hands ? 1.12 : 0.96) * (((u / 15) ** 2 + ((v - 3) / 12) ** 2) > 0.8 ? 0.72 : 1));
          continue;
        }
        if (d < petals) { put(x, y, [170, 166, 156], lit * (d > petals - 1.3 ? 0.66 : 0.92)); continue; }
        if (d < petals + 2) put(x, y, [10, 28, 30], 1, 80);
      } else {
        const ring = d / 1.6 - Math.floor(d / 1.6);
        if (d < 2.6) { put(x, y, [120, 170, 150], lit * 1.1); continue; }      // the crown
        if (d < 13) {
          let l = lit * (d > 12 ? 0.62 : 1);
          if (d > 6 && d < 10.5) {                                              // band of bosses
            const a = Math.atan2(v, u), boss = Math.abs(Math.sin(a * 9)) > 0.72 && Math.abs(d - 8.2) < 1.4;
            l *= boss ? 1.25 : 0.9;
          } else if (ring < 0.18) l *= 0.85;
          put(x, y, [110, 176, 146], l);
          continue;
        }
        if (d < 15) put(x, y, [10, 28, 30], 1, 80);
      }
    }
    ctx.putImageData(img, 0, 0);
    this.sprites.set(kind, cv);
    return cv;
  }

  /** the places on the floor, under the water (drawn with the floor) */
  drawFloor(ctx: CanvasRenderingContext2D, v: View) {
    for (const s of secretsNear(v.camX, v.camY, Math.max(v.w, v.h) / v.ppu)) {
      const cv = this.sprite(s.kind);
      ctx.drawImage(cv, Math.round((s.x - v.camX) * v.ppu + v.w / 2 - cv.width / 2), Math.round((s.y - v.camY) * v.ppu + v.h / 2 - cv.height / 2));
    }
  }

  /** a soft golden glow over them (stronger at night): they are special */
  drawGlow(ctx: CanvasRenderingContext2D, v: View, time: number, night: number) {
    const list = secretsNear(v.camX, v.camY, Math.max(v.w, v.h) / v.ppu);
    if (!list.length) return;
    ctx.globalCompositeOperation = 'lighter';
    for (const s of list) {
      const x = (s.x - v.camX) * v.ppu + v.w / 2, y = (s.y - v.camY) * v.ppu + v.h / 2, R = 46;
      const a = (0.08 + 0.12 * night) * (0.75 + 0.25 * Math.sin(time * 0.9 + s.x));
      const g = ctx.createRadialGradient(x, y, 0, x, y, R);
      g.addColorStop(0, `rgba(255,220,150,${a.toFixed(3)})`);
      g.addColorStop(1, 'rgba(255,220,150,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - R, y - R, R * 2, R * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}
