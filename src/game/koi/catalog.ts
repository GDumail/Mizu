import { hex, mix, mulberry32, pick, range, type RGB, type Rng } from '../../core/math';
import { getLang, t, type Key } from '../../i18n';
import { C, layer, makeGenome, type KoiGenome } from './genome';
import { EPITHETS, NOUNS, RARITY_NOUNS } from './names';

export const RARITIES = ['common', 'uncommon', 'rare', 'veryRare', 'epic', 'legendary', 'mythic'] as const;
export type Rarity = 0 | 1 | 2 | 3 | 4 | 5 | 6;
const PER_RARITY = 50; // size of the legacy catalogue per rarity

/** Distinct, readable rarity colors (mythic is drawn as a prism). */
export const RARITY_COLOR: string[] = ['#98a3a8', '#4fb36a', '#3b8fe2', '#f3a3c6', '#9a5ce6', '#f5a623', '#ff7ab0'];
/** CSS paint for rarity bars: solid colours, a yellow→orange gradient for legendary, a rainbow for mythic. */
export const RARITY_PAINT: string[] = [
  '#98a3a8', '#4fb36a', '#3b8fe2', '#f3a3c6', '#9a5ce6',
  'linear-gradient(90deg, #ffd84a, #f5a623, #f2741f)',
  'linear-gradient(90deg, #ff5fa2, #ffb347, #f6e35a, #6fe3a0, #5ad0ff, #a07bff, #ff5fa2)',
];
/** Sets both --rc (solid accent) and --rg (bar paint) on an element. */
export function setRarityVars(el: HTMLElement, r: number) {
  const paint = RARITY_PAINT[r];
  el.style.setProperty('--rc', RARITY_COLOR[r]);
  el.style.setProperty('--rg', paint);
  // vertical variant for side bars, circular variant for round chips
  el.style.setProperty('--rgv', paint.replace('90deg', '180deg'));
  el.style.setProperty('--rgc', paint.startsWith('linear') ? paint.replace('linear-gradient(90deg,', 'conic-gradient(from 0deg,').replace(/\)$/, '') + ', ' + paint.match(/#[0-9a-f]{6}/i)![0] + ')' : paint);
}
/** Per-spawn base weights in percent. Legendary & mythic are deliberately tiny. */
export const RARITY_WEIGHT = [58.34, 26, 10, 4, 1.5, 0.15, 0.01];
/** Seconds of harmonious swimming needed to befriend a koi. */
export const CAPTURE_TIME = [2.2, 2.8, 3.5, 4.4, 5.4, 6.8, 8.5];
export const CAPTURE_EXP = [10, 18, 30, 50, 85, 150, 300];
/** 0..1: how easily the koi gets startled by a fast approach. */
export const SKITTISH = [0, 0.1, 0.25, 0.4, 0.55, 0.7, 0.8];

/**
 * A koi "species" is now one unique individual: every koi in the pond is generated from a random
 * 32-bit seed, so the number of possible koi is unlimited. Legacy ids from v0.0.x ("s000".."s349")
 * still resolve to the original 350-koi catalogue so older saves keep their koi.
 */
export interface Species {
  id: string;
  rarity: Rarity;
  base: string;     // variety key (common..very rare) or noun key (epic+)
  epithet: number;  // index in EPITHETS, -1 for none
  seed: number;
}

const COMMON_V = ['kohaku', 'tancho', 'kigoi', 'benigoi', 'chagoi', 'soragoi', 'karasu', 'shiroUtsuri', 'hiUtsuri', 'kiUtsuri', 'ochiba', 'sanke'];
const UNCOMMON_V = ['sanke', 'showa', 'asagi', 'shusui', 'goshiki', 'kujaku', 'kumonryu', 'kohaku', 'tancho', 'shiroUtsuri'];
const RARE_V = ['kohaku', 'sanke', 'showa', 'asagi', 'kujaku', 'goshiki', 'chagoi', 'benigoi', 'kigoi', 'hiUtsuri'];
const METALLIC_V = ['hikariMuji', 'platinum', 'kujaku', 'kohaku', 'showa', 'kiUtsuri', 'ochiba', 'shusui'];

const UNREAL: RGB[] = ['#3fd3c9', '#ff8fc0', '#8d7bff', '#6fe39a', '#2f6df0', '#ff6a4d', '#c76bff', '#ffd166', '#5ad0ff', '#f25f8a', '#b5f25a', '#ff9a3c']
  .map(hex);

function build(): Species[] {
  const list: Species[] = [];
  for (let r = 0 as Rarity; r <= 6; r = (r + 1) as Rarity) {
    const rng = mulberry32(1000 + r * 7919);
    const used = new Set<string>();
    for (let i = 0; i < PER_RARITY; i++) {
      let base: string, ep: number;
      const pool = r === 0 ? COMMON_V : r === 1 ? UNCOMMON_V : r === 2 ? RARE_V : r === 3 ? METALLIC_V : RARITY_NOUNS[r];
      do {
        base = r <= 3 && i < pool.length ? pool[i] : pick(rng, pool);
        // the first koi of each variety keeps its plain name (common & uncommon)
        ep = r <= 1 && i < pool.length ? -1 : Math.floor(rng() * EPITHETS.length);
      } while (used.has(base + ep));
      used.add(base + ep);
      const index = list.length;
      list.push({ id: 's' + String(index).padStart(3, '0'), rarity: r, base, epithet: ep, seed: Math.floor(rng() * 1e9) });
    }
  }
  return list;
}

const LEGACY: Species[] = build();
const LEGACY_BY_ID = new Map(LEGACY.map(s => [s.id, s]));
export const STARTER_ID = LEGACY[0].id; // plain Kohaku

const POOLS: Record<number, string[]> = { 0: COMMON_V, 1: UNCOMMON_V, 2: RARE_V, 3: METALLIC_V, ...RARITY_NOUNS };

/** Builds a unique koi from a rarity and a seed (deterministic). */
export function makeSpecies(rarity: Rarity, seed: number): Species {
  const r = mulberry32(seed ^ 0x9e3779b9);
  const pool = POOLS[rarity];
  const base = pool[Math.floor(r() * pool.length)];
  // a quarter of the plainest koi keep a simple name ("Kohaku"); the rest get an epithet
  const epithet = rarity <= 1 && r() < 0.25 ? -1 : Math.floor(r() * EPITHETS.length);
  return { id: `k${rarity}${(seed >>> 0).toString(36)}`, rarity, base, epithet, seed: seed >>> 0 };
}

const byId = new Map<string, Species>();
/** Resolves any koi id (procedural "k…" or legacy "s…"). */
export function speciesById(id: string): Species {
  const legacy = LEGACY_BY_ID.get(id);
  if (legacy) return legacy;
  let s = byId.get(id);
  if (s) return s;
  const m = /^k([0-6])([0-9a-z]+)$/.exec(id);
  s = m ? makeSpecies(Number(m[1]) as Rarity, parseInt(m[2], 36)) : LEGACY[0];
  if (byId.size > 2000) byId.clear();
  byId.set(id, s);
  return s;
}

export function speciesName(s: Species): string {
  const fr = getLang() === 'fr';
  const noun = NOUNS[s.base];
  const baseName = noun ? noun[fr ? 1 : 0] : t(('variety.' + s.base) as Key);
  if (s.epithet < 0) return baseName;
  const e = EPITHETS[s.epithet];
  return fr ? `${baseName} ${e[1]}` : `${e[0]} ${baseName}`;
}

export const rarityName = (r: Rarity) => t(('rarity.' + RARITIES[r]) as Key);

// ---------------------------------------------------------------- genomes

const genomes = new Map<string, KoiGenome>();

export function genomeOf(s: Species): KoiGenome {
  let g = genomes.get(s.id);
  if (g) return g;
  const r = mulberry32(s.seed);
  g = makeGenomeFor(s, r);
  if (genomes.size > 600) genomes.clear(); // genomes are deterministic: safe to rebuild on demand
  genomes.set(s.id, g);
  return g;
}

function makeGenomeFor(s: Species, r: Rng): KoiGenome {
  switch (s.rarity) {
    case 0: return makeGenome(s.base, s.seed);
    case 1: {
      const g = makeGenome(s.base, s.seed);
      if (r() < 0.35) g.doitsu = mix(g.base, C.sumi, 0.6);
      if (r() < 0.2) g.finLength = range(r, 1.2, 1.5);
      return g;
    }
    case 2: {
      const g = makeGenome(s.base, s.seed);
      g.ginrin = true;
      g.finLength = range(r, 1.2, 1.55);
      if (r() < 0.3) g.layers.push(layer(r, pick(r, [C.red, C.orange, C.sumi]), 6, 0.68, 0.1, 0, 0, true));
      return g;
    }
    case 3: {
      const g = makeGenome(s.base, s.seed);
      g.metallic = range(r, 0.75, 1);
      g.finLength = range(r, 1.7, 2.05);
      g.ginrin = r() < 0.5;
      const tone = pick(r, [C.gold, C.platinum, hex('#f0a24a'), hex('#d9d2c0'), hex('#f4d27a')]);
      g.base = mix(g.base, tone, 0.55);
      g.finColor = mix(g.finColor, tone, 0.6);
      return g;
    }
    default: {
      // epic, legendary, mythic: colors that don't exist in real ponds
      const a = pick(r, UNREAL), b = pick(r, UNREAL.filter(c => c !== a));
      const g = makeGenome('kohaku', s.seed);
      g.variety = s.base;
      g.base = mix(a, [255, 255, 255], 0.25);
      g.layers = [layer(r, b, range(r, 2.2, 3.4), range(r, 0.47, 0.54), 0.2)];
      if (r() < 0.4) g.layers.push(layer(r, mix(a, [20, 20, 40], 0.6), 6.5, 0.66, 0.1, 0, 0, true));
      if (r() < 0.35) g.net = mix(a, [10, 20, 40], 0.4);
      g.finColor = mix(b, [255, 255, 255], 0.35);
      g.finEdge = mix(a, [255, 255, 255], 0.6);
      g.ginrin = true;
      g.metallic = s.rarity >= 5 ? 0.6 : range(r, 0.2, 0.6);
      g.finLength = s.rarity === 4 ? range(r, 1.5, 1.95) : s.rarity === 5 ? range(r, 2.05, 2.35) : range(r, 2.25, 2.55);
      g.glow = mix(a, [255, 255, 255], 0.3);
      g.sparkle = s.rarity >= 5 ? mix(b, [255, 240, 200], 0.5) : undefined;
      g.scale = s.rarity === 4 ? 1.05 : 1.14;
      // legendary sparkles are warm gold; mythics override below with white glitter
      if (s.rarity === 5) g.sparkle = [255, 214, 120];
      if (s.rarity === 5) g.animHue = range(r, 0.04, 0.09) * (r() < 0.5 ? -1 : 1);
      if (s.rarity === 6) {
        // mythics take the legendary look (two unreal colours drifting through the rainbow,
        // veil fins) but brighter, bigger and covered in glitter, with a white-gold aura
        g.animHue = range(r, 0.07, 0.12) * (r() < 0.5 ? -1 : 1);
        g.metallic = 0.95;
        g.shine = 1;
        g.base = mix(g.base, [255, 255, 255], 0.2);
        g.glow = [255, 248, 236];
        g.sparkle = [255, 252, 240];
        g.scale = 1.32;
      }
      return g;
    }
  }
}

/** Weighted rarity roll; `luck` > 1 shifts odds toward rarer koi. */
export function rollRarity(rng: Rng, luck = 1): Rarity {
  const w = RARITY_WEIGHT.map((x, i) => (i >= 2 ? x * Math.pow(luck, (i - 1) * 0.75) : x));
  const total = w.reduce((a, b) => a + b, 0);
  let v = rng() * total;
  for (let i = 0; i < w.length; i++) if ((v -= w[i]) <= 0) return i as Rarity;
  return 0;
}

/** A brand-new, never-seen-before koi of the given rarity. */
export function randomSpecies(rng: Rng, rarity: Rarity): Species {
  return makeSpecies(rarity, Math.floor(rng() * 4294967296));
}
