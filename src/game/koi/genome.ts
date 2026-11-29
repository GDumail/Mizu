import { fbm, hex, mulberry32, pick, range, type RGB, type Rng } from '../../core/math';

/** A pattern layer painted over the base color in body-local space. */
export interface PatchLayer {
  color: RGB;
  freq: number;      // noise frequency (patch size)
  thresh: number;    // higher = fewer patches
  seed: number;
  dorsal: number;    // >0 favors the back (center line), <0 favors flanks
  head: number;      // bias on the head area (u < 0.18)
  tail: number;      // bias on the tail area (u > 0.75)
  spots?: boolean;   // small sharp spots (sumi)
}

export interface KoiGenome {
  variety: string;
  seed: number;
  base: RGB;
  layers: PatchLayer[];
  tancho?: RGB;          // round head mark
  net?: RGB;             // reticulated scale net (asagi, chagoi...)
  doitsu?: RGB;          // row of big dorsal scales
  metallic: number;      // 0..1 sheen
  finColor: RGB;
  finEdge?: RGB;
  finLength: number;     // 1 = standard, ~1.9 = butterfly
  bodyWidth: number;     // relative half width (0.12..0.15)
  eye: RGB;
  // ---- rarity traits ----
  ginrin?: boolean;      // sparkling scales
  animHue?: number;      // rainbow outline drift speed (legendary, mythic)
  prism?: boolean;       // prismatic rainbow body (mythic)
  glow?: RGB;            // soft aura
  sparkle?: RGB;         // particle color
  scale?: number;        // body size multiplier
  patch?: { u: number; y: number; ru: number; ry: number; color: RGB; round?: boolean }; // one hand-placed blotch (logo koi)
  /** mythic rainbow pattern: shapes bitmask (1 diagonals, 2 chevrons, 4 rounds, 8 rings, 16 full prism) */
  prismShapes?: number;
  prismFreq?: number;
  prismWidth?: number;
  prismBase?: RGB;
  prismSeed?: number;
  /** extra brilliance (mythic): brighter body, more glittering scales */
  shine?: number;
}

export const C = {
  white: hex('#f4efe6'), cream: hex('#efe4cf'), red: hex('#d8452f'), deepRed: hex('#b8291f'),
  orange: hex('#ec7a2c'), black: hex('#1f1d22'), sumi: hex('#2a2729'), yellow: hex('#f1c445'),
  gold: hex('#e9b83f'), platinum: hex('#e6e8ea'), blueGrey: hex('#7d97a8'), indigo: hex('#4f6b86'),
  brown: hex('#9a6a3d'), bronze: hex('#b4874a'), olive: hex('#8d8d5a'), lavender: hex('#b7a9c9'),
};

export const layer = (r: Rng, color: RGB, freq: number, thresh: number, dorsal = 0.15, head = 0, tail = 0, spots = false): PatchLayer =>
  ({ color, freq, thresh, seed: Math.floor(r() * 1e6), dorsal, head, tail, spots });

type Recipe = (r: Rng) => Omit<KoiGenome, 'variety' | 'seed' | 'metallic' | 'finLength' | 'bodyWidth' | 'eye'> & Partial<KoiGenome>;

/** Common / uncommon varieties inspired by real koi breeds. */
export const RECIPES: Record<string, Recipe> = {
  kohaku: r => ({ base: C.white, layers: [layer(r, C.red, range(r, 2.2, 3.6), range(r, 0.47, 0.55), 0.25, 0.08, -0.05)], finColor: C.white }),
  tancho: () => ({ base: C.white, layers: [], tancho: C.red, finColor: C.white }),
  sanke: r => ({ base: C.white, layers: [layer(r, C.red, range(r, 2.4, 3.4), range(r, 0.5, 0.56), 0.25), layer(r, C.sumi, 7, 0.66, 0.1, -0.2, 0, true)], finColor: C.white, finEdge: C.sumi }),
  showa: r => ({ base: C.black, layers: [layer(r, C.white, 2.6, 0.48, -0.05), layer(r, C.red, 3, 0.53, 0.2, 0.1)], finColor: C.sumi, finEdge: C.white }),
  shiroUtsuri: r => ({ base: C.black, layers: [layer(r, C.white, 2.4, 0.47, -0.05)], finColor: C.sumi, finEdge: C.white }),
  hiUtsuri: r => ({ base: C.black, layers: [layer(r, C.orange, 2.4, 0.47, -0.05)], finColor: C.sumi, finEdge: C.orange }),
  kiUtsuri: r => ({ base: C.black, layers: [layer(r, C.yellow, 2.4, 0.47, -0.05)], finColor: C.sumi, finEdge: C.yellow }),
  asagi: r => ({ base: C.blueGrey, layers: [layer(r, C.orange, 3, 0.45, -0.6, -0.2)], net: C.indigo, finColor: C.orange }),
  shusui: r => ({ base: C.blueGrey, layers: [layer(r, C.red, 3, 0.47, -0.55)], doitsu: C.indigo, finColor: C.red }),
  kigoi: () => ({ base: C.yellow, layers: [], finColor: C.yellow }),
  benigoi: () => ({ base: C.deepRed, layers: [], finColor: C.red }),
  chagoi: () => ({ base: C.brown, layers: [], net: C.bronze, finColor: C.bronze }),
  soragoi: () => ({ base: C.blueGrey, layers: [], net: hex('#6a8393'), finColor: C.blueGrey }),
  karasu: () => ({ base: C.black, layers: [], finColor: C.white, finEdge: C.sumi }),
  goshiki: r => ({ base: C.white, layers: [layer(r, C.red, 3, 0.5, 0.25)], net: C.indigo, finColor: C.white }),
  hikariMuji: () => ({ base: C.gold, layers: [], finColor: C.gold, metallic: 0.8 }),
  platinum: () => ({ base: C.platinum, layers: [], finColor: C.platinum, metallic: 0.8 }),
  kujaku: r => ({ base: C.platinum, layers: [layer(r, C.orange, 2.8, 0.5, 0.2)], net: hex('#7c8b8c'), finColor: C.platinum, metallic: 0.6 }),
  ochiba: r => ({ base: C.blueGrey, layers: [layer(r, C.bronze, 2.6, 0.5, 0.15)], finColor: C.blueGrey }),
  kumonryu: r => ({ base: C.black, layers: [layer(r, C.white, 2.2, 0.5, -0.1)], doitsu: C.black, finColor: C.sumi, finEdge: C.white }),
};

export function makeGenome(variety: string, seed: number): KoiGenome {
  const r = mulberry32(seed * 7919 + 13);
  const rec = (RECIPES[variety] ?? RECIPES.kohaku)(r);
  return {
    variety,
    seed,
    metallic: 0,
    finLength: 1,
    bodyWidth: range(r, 0.14, 0.158),
    eye: hex('#141217'),
    ...rec,
  };
}

export function randomCommonGenome(r: Rng): KoiGenome {
  const v = pick(r, Object.keys(RECIPES));
  const g = makeGenome(v, Math.floor(r() * 1e9));
  if (r() < 0.12) g.finLength = range(r, 1.6, 2);
  return g;
}

/** Returns the pattern color at body-local coordinates. u: 0 head → 1 tail, v: -1..1 lateral, y: lateral in body lengths. */
export function patternColor(g: KoiGenome, u: number, v: number, y: number): RGB {
  let col = g.base;
  const av = Math.abs(v);
  for (const L of g.layers) {
    const f = L.spots ? L.freq * 1.6 : L.freq;
    let n = fbm(u * f * 1.6 + L.seed * 0.001, y * f * 1.6 + (L.seed % 977), L.seed, L.spots ? 2 : 3);
    n += L.dorsal * (0.5 - av);
    if (u < 0.18) n += L.head;
    if (u > 0.75) n += L.tail;
    if (n > L.thresh) col = L.color;
  }
  if (g.patch) {
    const p = g.patch;
    const du = (u - p.u) / p.ru, dy = (y - p.y) / p.ry;
    // organic, slightly ragged edge
    if (du * du + dy * dy < 1 + (p.round ? 0 : (fbm(u * 14, y * 14, 917, 2) - 0.5) * 0.7)) col = p.color;
  }
  if (g.tancho) {
    const du = (u - 0.1) / 0.055, dv = y / 0.042;
    if (du * du + dv * dv < 1) col = g.tancho;
  }
  if (g.net && u > 0.12 && u < 0.86) {
    // diamond scale lattice
    const a = (u * 34 + y * 34 + 100) % 1, b = (u * 34 - y * 34 + 100) % 1;
    if (a < 0.16 || b < 0.16) col = [col[0] * 0.55 + g.net[0] * 0.45, col[1] * 0.55 + g.net[1] * 0.45, col[2] * 0.55 + g.net[2] * 0.45];
  }
  if (g.doitsu && u > 0.16 && u < 0.84 && Math.abs(y) < 0.03) {
    if ((u * 26) % 1 < 0.6) col = g.doitsu;
  }
  return col;
}
