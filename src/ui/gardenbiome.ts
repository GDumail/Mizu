import { clamp, mix, type RGB } from '../core/math';
import { biomeAt, BIOMES, waterLook, type BiomeId, type BiomeW } from '../game/world/biomes';
import { FC, floorPixels } from '../game/world/floorgen';

/**
 * The garden's bed, taken from the real pond: a spot well inside the chosen biome, drawn by the
 * same floor generator as the open water, under that biome's own water colour.
 */

/** the biomes a garden can take the look of (the open water's currents are not a place to settle) */
export const GARDEN_BIOMES = BIOMES.filter(b => b !== 'stream');

/** world units per garden pixel: a garden koi (24 px before its level) is a real koi (36) */
export const SCALE = 1.5;
const DAY_WATER: RGB = [47, 115, 117];

const spots = new Map<BiomeId, { x: number; y: number }>();
const probe = {} as BiomeW;

/** a place deep inside a biome (cached): the centre and a ring around it all belong to it */
export function spotOf(b: BiomeId, span: number): { x: number; y: number } {
  const hit = spots.get(b);
  if (hit) return hit;
  const inside = (x: number, y: number) => {
    biomeAt(x, y, probe, true);
    return probe[b] > 0.92 && probe.stream < 0.03;
  };
  let found = { x: 0, y: 0 };
  if (b !== 'garden') {
    search: for (let ring = 1; ring < 120; ring++) {
      const R = ring * 700, n = 6 * ring;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, x = Math.cos(a) * R, y = Math.sin(a) * R;
        if (!inside(x, y)) continue;
        let ok = true;
        for (let k = 0; k < 8 && ok; k++) { const q = (k / 8) * Math.PI * 2; ok = inside(x + Math.cos(q) * span, y + Math.sin(q) * span); }
        if (ok) { found = { x, y }; break search; }
      }
    }
  }
  spots.set(b, found);
  return found;
}

/** the garden bed of a biome, `W` × `H` garden pixels */
export function biomeBed(b: BiomeId, W: number, H: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d')!;
  const ww = W * SCALE, wh = H * SCALE;
  const at = spotOf(b, Math.hypot(ww, wh) / 2);
  const x0 = at.x - ww / 2, y0 = at.y - wh / 2;
  // the floor, chunk by chunk (64 px each at this scale: no seams)
  const ppu = 1 / SCALE, size = Math.round(FC * ppu);
  const img = c.createImageData(size, size);
  for (let cy = Math.floor(y0 / FC); cy * FC < y0 + wh; cy++) {
    for (let cx = Math.floor(x0 / FC); cx * FC < x0 + ww; cx++) {
      img.data.set(floorPixels(cx, cy, ppu).subarray(0, size * size * 4));
      c.putImageData(img, Math.round((cx * FC - x0) * ppu), Math.round((cy * FC - y0) * ppu));
    }
  }
  // its water, as in the open pond by day: clearer, milky, golden, dark... (see WATER)
  biomeAt(at.x, at.y, probe, true);
  const wl = waterLook(probe);
  const css = (k: RGB, a = 1) => `rgba(${k[0] | 0},${k[1] | 0},${k[2] | 0},${a})`;
  c.globalCompositeOperation = 'multiply';
  c.fillStyle = css(mix(DAY_WATER, [255, 255, 255], clamp(0.42 + wl.clear, 0.2, 0.97)));
  c.fillRect(0, 0, W, H);
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = css(mix(DAY_WATER, wl.tint, Math.min(0.8, wl.tintK)), 0.3 * clamp(1 - wl.veil, 0.1, 1.5));
  c.fillRect(0, 0, W, H);
  // the banks: the water darkens softly toward the edges
  const g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) / 2);
  g.addColorStop(0, 'rgba(20,40,36,0)');
  g.addColorStop(1, 'rgba(20,40,36,0.35)');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  return cv;
}
