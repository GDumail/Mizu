import { fbm, hash2, smoothstep, vnoise, type RGB } from '../../core/math';
import { BIOMES, biomeAt, SHADERS, type BiomeId, type BiomeW, type Shader } from './biomes';
import { LAND_SHADERS } from './lands';

const ALL: Partial<Record<BiomeId, Shader>> = { ...SHADERS, ...LAND_SHADERS };

/** floor chunks are smaller so one rebuild never costs more than a few milliseconds */
export const FC = 96;

const SAND: RGB = [196, 188, 154];
const SILT: RGB = [150, 142, 112];
const MOSS: RGB = [118, 140, 88];
const PEBBLES: RGB[] = [[170, 166, 156], [140, 132, 120], [196, 184, 160], [120, 118, 116], [178, 150, 120]];
const ROCK: RGB = [128, 128, 124];

/**
 * RGBA pixels of one floor chunk. Pure and DOM-free so it can run in a worker:
 * the main thread only uploads the result.
 */
export function floorPixels(cx: number, cy: number, ppu: number): Uint8ClampedArray {
  const size = Math.ceil(FC * ppu);
  const d = new Uint8ClampedArray(size * size * 4);
  const x0 = cx * FC, y0 = cy * FC;
  const inv = 1 / ppu;
  const PEB = 7;   // pebble cell size
  const RCK = 64;  // rock cell size
  // biome weights on a coarse grid, bilinearly interpolated per pixel
  const G = 6, GN = Math.ceil(size / G) + 2;
  const grid: Record<string, Float32Array> = {};
  for (const bi of BIOMES) grid[bi] = new Float32Array(GN * GN);
  const tmp = {} as BiomeW;
  for (let gy = 0; gy < GN; gy++) for (let gx = 0; gx < GN; gx++) {
    biomeAt(x0 + gx * G * inv, y0 + gy * G * inv, tmp, true);
    for (const bi of BIOMES) grid[bi][gy * GN + gx] = tmp[bi];
  }
  const wAt = (bi: string, px: number, py: number) => {
    const fx = px / G, fy = py / G, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const a = grid[bi], i = iy * GN + ix;
    return (a[i] * (1 - tx) + a[i + 1] * tx) * (1 - ty) + (a[i + GN] * (1 - tx) + a[i + GN + 1] * tx) * ty;
  };
  const sc = [0, 0, 0];
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const wx = x0 + (px + 0.5) * inv, wy = y0 + (py + 0.5) * inv;
      let r = 0, g = 0, b = 0;
      const wG = wAt('garden', px, py);
      if (wG > 0.01) {
      const n = fbm(wx / 110, wy / 110, 3, 3);
      const m = fbm(wx / 47 + 40, wy / 47, 9, 2);
      // soft blend sand → silt → moss
      const ts = smoothstep(0.5, 0.62, n), tm = smoothstep(0.46, 0.36, n);
      const shadeM = 0.9 + 0.1 * m;
      r = (SILT[0] + (SAND[0] - SILT[0]) * ts + (MOSS[0] - SILT[0]) * tm) * shadeM;
      g = (SILT[1] + (SAND[1] - SILT[1]) * ts + (MOSS[1] - SILT[1]) * tm) * shadeM;
      b = (SILT[2] + (SAND[2] - SILT[2]) * ts + (MOSS[2] - SILT[2]) * tm) * shadeM;
      // posterise lightly for a pixel-art feel
      r = Math.round(r / 6) * 6; g = Math.round(g / 6) * 6; b = Math.round(b / 6) * 6;
      // grain
      const gr = hash2(Math.floor(wx), Math.floor(wy), 5);
      if (gr > 0.93) { r += 14; g += 14; b += 12; } else if (gr < 0.05) { r -= 14; g -= 14; b -= 12; }

      // big rocks
      const rcx = Math.floor(wx / RCK), rcy = Math.floor(wy / RCK);
      let rocked = false;
      for (let oy = -1; oy <= 1 && !rocked; oy++) for (let ox = -1; ox <= 1; ox++) {
        const hx = rcx + ox, hy = rcy + oy;
        if (hash2(hx, hy, 77) > 0.22) continue;
        const ccx = (hx + 0.2 + hash2(hx, hy, 78) * 0.6) * RCK, ccy = (hy + 0.2 + hash2(hx, hy, 79) * 0.6) * RCK;
        const rad = 7 + hash2(hx, hy, 80) * 13;
        const dx = wx - ccx, dy = wy - ccy;
        const ang = Math.atan2(dy, dx);
        const rr = rad * (0.82 + 0.3 * vnoise(Math.cos(ang) * 2 + hx, Math.sin(ang) * 2 + hy, 81));
        const dist = Math.hypot(dx, dy);
        if (dist < rr) {
          const nx = dx / rr, ny = dy / rr;
          let l = 0.82 - (nx + ny) * 0.28 + (1 - dist / rr) * 0.12;
          l = Math.round(l * 5) / 5;
          const tone = 0.9 + 0.2 * hash2(hx, hy, 82);
          const moss = vnoise(wx / 5, wy / 5, 83) > 0.62 && ny < 0;
          r = (moss ? 110 : ROCK[0] * tone) * l; g = (moss ? 140 : ROCK[1] * tone) * l; b = (moss ? 92 : ROCK[2] * tone) * l;
          if (dist > rr - inv * 1.2) { r *= 0.55; g *= 0.58; b *= 0.6; }
          rocked = true; break;
        } else if (dist < rr + 3) { // contact shadow
          r *= 0.82; g *= 0.84; b *= 0.86;
        }
      }

      // pebbles
      if (!rocked && m > 0.42) {
        const pcx = Math.floor(wx / PEB), pcy = Math.floor(wy / PEB);
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
          const hx = pcx + ox, hy = pcy + oy;
          const hh = hash2(hx, hy, 11);
          if (hh > (m - 0.42) * 1.4) continue;
          const ccx = (hx + hash2(hx, hy, 12)) * PEB, ccy = (hy + hash2(hx, hy, 13)) * PEB;
          const rad = 1.2 + hash2(hx, hy, 14) * 2.4;
          const dx = (wx - ccx) / rad, dy = (wy - ccy) / (rad * (0.75 + 0.3 * hash2(hx, hy, 15)));
          const q = dx * dx + dy * dy;
          if (q < 1) {
            const pc = PEBBLES[(hash2(hx, hy, 16) * PEBBLES.length) | 0];
            const l = q > 0.6 ? 0.72 : dx + dy < -0.5 ? 1.16 : 0.95;
            r = pc[0] * l; g = pc[1] * l; b = pc[2] * l;
          }
        }
      }
      r *= wG; g *= wG; b *= wG;
      }
      for (let bi = 1; bi < BIOMES.length; bi++) {
        const id = BIOMES[bi];
        if (id === 'stream') continue; // streams flow over the floor: overlay below
        const sh = ALL[id];
        if (!sh) continue;
        const w = wAt(id, px, py);
        if (w <= 0.01) continue;
        sh(wx, wy, inv, sc);
        r += sc[0] * w; g += sc[1] * w; b += sc[2] * w;
      }
      // stream: the water runs over whatever floor is there, keeping its colours. Smooth bands of
      // washed (lighter) and settled (darker) water along the current, never a different ground.
      const ws = wAt('stream', px, py);
      if (ws > 0.01) {
        const vein = smoothstep(0.1, 0.0, Math.abs(fbm(wx / 90, wy / 90, 25, 2) - 0.5));
        const wash = fbm(wx / 34, wy / 34, 22, 2);
        const l = 1 + ws * (0.1 * (wash - 0.5) + 0.07 - 0.08 * vein);
        r *= l; g *= l; b *= l * (1 + 0.03 * ws);
      }
      const k = (py * size + px) * 4;
      d[k] = r; d[k + 1] = g; d[k + 2] = b; d[k + 3] = 255;
    }
  }
  return d;
}
