import { biomeAt, BIOMES, type BiomeId, type BiomeW } from '../game/world/biomes';

/**
 * Where a garden is: a spot of the real pond well inside the chosen biome (the garden then draws
 * that very place, exactly as the open pond does).
 */

/** the biomes a garden can take the look of (the open water's currents are not a place to settle) */
export const GARDEN_BIOMES = BIOMES.filter(b => b !== 'stream');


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
