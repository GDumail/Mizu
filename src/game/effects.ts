import { mulberry32 } from '../core/math';
import { getLang } from '../i18n';
import { onCacheClear, parentsOf, speciesById, type Species } from './koi/catalog';
import { JA_EFFECTS } from '../i18n/ja-content';

/** Context a passive effect can read to decide its strength. */
export interface EffectCtx { night: number; rain: number; season: number; still: boolean; surge: boolean }

export interface Mods {
  speed: number; turn: number; capture: number; luck: number; exp: number;
  calm: number;        // 0..1, reduces skittishness
  reach: number;       // befriending distance multiplier
  magnet: number;      // nearby koi drift toward you
  stillCapture: boolean;
  sense: number;       // 0 none, else minimum rarity shown by edge markers
  density: number;     // extra koi around
  doubleChance: number;
  glide: number;       // keeps momentum
}
export const defaultMods = (): Mods => ({
  speed: 1, turn: 1, capture: 1, luck: 1, exp: 1, calm: 0, reach: 1, magnet: 0,
  stillCapture: false, sense: 0, density: 0, doubleChance: 0, glide: 0,
});

/** Active abilities are executed by the game through this small interface. */
export interface ActiveHost {
  dash(mul: number, seconds: number): void;
  blink(distanceLengths: number): void;
  warp(distance: number): void;
  slowWorld(factor: number, seconds: number): void;
  lure(seconds: number, strength: number): void;
  gravity(seconds: number, strength: number): void;
  calmAll(seconds: number): void;
  reveal(seconds: number): void;
  pulseCapture(amount: number): void;
  summon(minRarity: number, luck: number): void;
  setWeather(): void;
}

export type Icon = 'dash' | 'blink' | 'warp' | 'time' | 'lure' | 'eye' | 'calm' | 'pulse' | 'summon' | 'cloud';

export interface Effect {
  id: string;
  tier: number; // minimum rarity (1 = uncommon ... 6 = mythic)
  name: [string, string];
  desc: [string, string];
  passive?: (m: Mods, p: number, c: EffectCtx) => void;
  active?: { cd: number; icon: Icon; use: (h: ActiveHost, p: number) => void };
  /** only boosts EXP: useless to a level-10 koi, so never its level-10 bonus */
  xp?: true;
}

const pct = (x: number) => Math.round(x * 100);

/** ~50 effects. `p` (power) grows with rarity above the effect tier and with stars. */
export const EFFECTS: Effect[] = [
  // ---------------- tier 1 · uncommon ----------------
  { id: 'swift', tier: 1, name: ['Swift Fins', 'Nageoires vives'], desc: ['Swim a little faster.', 'Nage un peu plus vite.'], passive: (m, p) => { m.speed += 0.08 * p; } },
  { id: 'agile', tier: 1, name: ['Supple Spine', 'Échine souple'], desc: ['Turn more tightly.', 'Vire plus serré.'], passive: (m, p) => { m.turn += 0.15 * p; } },
  { id: 'gentle', tier: 1, name: ['Gentle Soul', 'Âme douce'], desc: ['Koi startle less easily.', 'Les koi s’effraient moins.'], passive: (m, p) => { m.calm += 0.18 * p; } },
  { id: 'friendly', tier: 1, name: ['Friendly', 'Avenante'], desc: ['Befriend koi a bit faster.', 'Se lie d’amitié un peu plus vite.'], passive: (m, p) => { m.capture += 0.1 * p; } },
  { id: 'scholar', xp: true, tier: 1, name: ['Curious', 'Curieuse'], desc: ['Earn a little more EXP.', 'Gagne un peu plus d’EXP.'], passive: (m, p) => { m.exp += 0.05 * p; } },
  { id: 'lucky', tier: 1, name: ['Four-leaf', 'Trèfle'], desc: ['Rare koi appear a bit more often.', 'Les koi rares apparaissent un peu plus.'], passive: (m, p) => { m.luck += 0.05 * p; } },
  { id: 'reach', tier: 1, name: ['Wide Wake', 'Large sillage'], desc: ['Befriend from further away.', 'Se lie de plus loin.'], passive: (m, p) => { m.reach += 0.12 * p; } },
  { id: 'meditate', tier: 1, name: ['Meditation', 'Méditation'], desc: ['Befriending continues while resting beside a koi.', 'Le lien progresse même immobile près d’une koi.'], passive: m => { m.stillCapture = true; } },
  { id: 'glide', tier: 1, name: ['Glide', 'Glisse'], desc: ['Keep your momentum longer.', 'Garde ton élan plus longtemps.'], passive: (m, p) => { m.glide += 0.3 * p; } },
  { id: 'bubble', tier: 1, name: ['Bubble Hop', 'Saut de bulle'], desc: ['A short burst forward.', 'Un petit élan vers l’avant.'], active: { cd: 6, icon: 'dash', use: (h, p) => h.dash(1.5 + 0.1 * p, 0.6) } },
  { id: 'call', tier: 1, name: ['Soft Call', 'Appel doux'], desc: ['Nearby koi come closer for a moment.', 'Les koi proches s’approchent un instant.'], active: { cd: 14, icon: 'lure', use: (h, p) => h.lure(3, 0.5 * p) } },

  // ---------------- tier 2 · rare ----------------
  { id: 'dash', tier: 2, name: ['Dash', 'Élan'], desc: ['Dash forward.', 'Fonce droit devant.'], active: { cd: 6, icon: 'dash', use: (h, p) => h.dash(1.9 + 0.1 * p, 1) } },
  { id: 'rainborn', tier: 2, name: ['Rainborn', 'Fille de la pluie'], desc: ['Much faster in the rain.', 'Bien plus rapide sous la pluie.'], passive: (m, p, c) => { m.speed += 0.25 * p * c.rain; } },
  { id: 'nocturne', tier: 2, name: ['Nocturne', 'Nocturne'], desc: ['Faster and luckier at night.', 'Plus rapide et chanceuse la nuit.'], passive: (m, p, c) => { m.speed += 0.15 * p * c.night; m.luck += 0.06 * p * c.night; } },
  { id: 'sunbath', xp: true, tier: 2, name: ['Sunbather', 'Bain de soleil'], desc: ['More EXP during the day.', 'Plus d’EXP le jour.'], passive: (m, p, c) => { m.exp += 0.1 * p * (1 - c.night); } },
  { id: 'blossom', tier: 2, name: ['Blossom Heart', 'Cœur fleuri'], desc: ['Luckier in spring.', 'Plus chanceuse au printemps.'], passive: (m, p, c) => { if (c.season === 0) m.luck += 0.12 * p; } },
  { id: 'summer', tier: 2, name: ['Summer Current', 'Courant d’été'], desc: ['Faster in summer.', 'Plus rapide en été.'], passive: (m, p, c) => { if (c.season === 1) m.speed += 0.2 * p; } },
  { id: 'autumn', tier: 2, name: ['Autumn Whisper', 'Murmure d’automne'], desc: ['Befriends faster in autumn.', 'Se lie plus vite en automne.'], passive: (m, p, c) => { if (c.season === 2) m.capture += 0.3 * p; } },
  { id: 'winter', tier: 2, name: ['Winter Calm', 'Calme d’hiver'], desc: ['Koi stay calm in winter.', 'Les koi restent calmes en hiver.'], passive: (m, p, c) => { if (c.season === 3) m.calm += 0.5 * p; } },
  { id: 'magnet', tier: 2, name: ['Kindred', 'Affinité'], desc: ['Nearby koi gently drift toward you.', 'Les koi proches dérivent vers toi.'], passive: (m, p) => { m.magnet += 0.35 * p; } },
  { id: 'sonar', tier: 2, name: ['Sonar', 'Sonar'], desc: ['Reveal rare koi around you.', 'Révèle les koi rares alentour.'], active: { cd: 20, icon: 'eye', use: (h, p) => h.reveal(6 + 2 * p) } },
  { id: 'lure', tier: 2, name: ['Lure', 'Leurre'], desc: ['Every koi on screen swims toward you.', 'Toutes les koi visibles nagent vers toi.'], active: { cd: 18, icon: 'lure', use: (h, p) => h.lure(5, 1 * p) } },

  // ---------------- tier 3 · very rare ----------------
  { id: 'tailwind', tier: 3, name: ['Tailwind', 'Vent arrière'], desc: ['Swim much faster.', 'Nage beaucoup plus vite.'], passive: (m, p) => { m.speed += 0.22 * p; } },
  { id: 'whirl', tier: 3, name: ['Whirlpool', 'Tourbillon'], desc: ['Turn on a pebble.', 'Vire sur un galet.'], passive: (m, p) => { m.turn += 0.35 * p; } },
  { id: 'harmony', tier: 3, name: ['Harmony', 'Harmonie'], desc: ['Befriend koi much faster.', 'Se lie beaucoup plus vite.'], passive: (m, p) => { m.capture += 0.25 * p; } },
  { id: 'sage', xp: true, tier: 3, name: ['Old Sage', 'Vieux sage'], desc: ['Earn much more EXP.', 'Gagne beaucoup plus d’EXP.'], passive: (m, p) => { m.exp += 0.15 * p; } },
  { id: 'fortune', tier: 3, name: ['Fortune', 'Fortune'], desc: ['Rare koi appear more often.', 'Les koi rares apparaissent plus souvent.'], passive: (m, p) => { m.luck += 0.1 * p; } },
  { id: 'sprint', tier: 3, name: ['Sprint', 'Sprint'], desc: ['A long burst of speed.', 'Une longue pointe de vitesse.'], active: { cd: 10, icon: 'dash', use: (h, p) => h.dash(1.8 + 0.1 * p, 3) } },
  { id: 'serenity', tier: 3, name: ['Serenity', 'Sérénité'], desc: ['No koi flees for a while.', 'Aucune koi ne fuit pendant un temps.'], active: { cd: 30, icon: 'calm', use: (h, p) => h.calmAll(8 + 2 * p) } },
  { id: 'echo', tier: 3, name: ['Echo', 'Écho'], desc: ['Instantly deepen the bond with koi nearby.', 'Renforce aussitôt le lien avec les koi proches.'], active: { cd: 16, icon: 'pulse', use: (h, p) => h.pulseCapture(0.25 + 0.05 * p) } },
  { id: 'sense', tier: 3, name: ['Sixth Sense', 'Sixième sens'], desc: ['Always sense Very rare koi and above.', 'Sent toujours les koi Très rares et plus.'], passive: m => { m.sense = m.sense ? Math.min(m.sense, 3) : 3; } },
  { id: 'surge', tier: 3, name: ['Joyful Surge', 'Élan de joie'], desc: ['Faster for a moment after each new friend.', 'Plus rapide un instant après chaque lien.'], passive: (m, p, c) => { if (c.surge) m.speed += 0.35 * p; } },

  // ---------------- tier 4 · epic ----------------
  { id: 'blink', tier: 4, name: ['Blink', 'Clignement'], desc: ['Teleport a short distance ahead.', 'Se téléporte un peu plus loin.'], active: { cd: 5, icon: 'blink', use: (h, p) => h.blink(3 + 0.5 * p) } },
  { id: 'slow', tier: 4, name: ['Still Water', 'Eau dormante'], desc: ['Slow the whole pond down.', 'Ralentit toute la mare.'], active: { cd: 18, icon: 'time', use: (h, p) => h.slowWorld(0.4, 5 + p) } },
  { id: 'plenty', tier: 4, name: ['Plenty', 'Abondance'], desc: ['More koi gather around you.', 'Plus de koi se rassemblent autour de toi.'], passive: (m, p) => { m.density += Math.round(2 * p); } },
  { id: 'rainmaker', tier: 4, name: ['Rainmaker', 'Faiseuse de pluie'], desc: ['Change the weather.', 'Change la météo.'], active: { cd: 60, icon: 'cloud', use: h => h.setWeather() } },
  { id: 'gravity', tier: 4, name: ['Gravity Well', 'Puits de gravité'], desc: ['Slowly draws the koi on screen to your side.', 'Attire lentement à toi les koi visibles à l’écran.'], active: { cd: 25, icon: 'lure', use: (h, p) => h.gravity(4 + p, p) } },
  { id: 'starseek', tier: 4, name: ['Star Seeker', 'Chercheuse d’étoiles'], desc: ['Always sense Epic koi and above.', 'Sent toujours les koi Épiques et plus.'], passive: m => { m.sense = m.sense ? Math.min(m.sense, 4) : 4; } },
  { id: 'double', tier: 4, name: ['Twin Joy', 'Double joie'], desc: ['Chance to earn double EXP.', 'Chance de gagner le double d’EXP.'], passive: (m, p) => { m.doubleChance += 0.08 * p; } },
  { id: 'current2', tier: 4, name: ['River Current', 'Courant fluvial'], desc: ['Swim much faster and keep your momentum.', 'Nage bien plus vite et garde l’élan.'], passive: (m, p) => { m.speed += 0.2 * p; m.glide += 0.4 * p; } },

  // ---------------- tier 5 · legendary ----------------
  { id: 'warp', tier: 5, name: ['Warp', 'Distorsion'], desc: ['Teleport to a distant part of the pond.', 'Se téléporte dans une autre partie de la mare.'], active: { cd: 30, icon: 'warp', use: (h, p) => h.warp(900 + 200 * p) } },
  { id: 'dragon', tier: 5, name: ['Dragon Rush', 'Ruée du dragon'], desc: ['A mighty, long dash.', 'Un élan puissant et long.'], active: { cd: 8, icon: 'dash', use: (h, p) => h.dash(2.8 + 0.2 * p, 2) } },
  { id: 'golden', xp: true, tier: 5, name: ['Golden Touch', 'Toucher d’or'], desc: ['Earn far more EXP.', 'Gagne bien plus d’EXP.'], passive: (m, p) => { m.exp += 0.2 * p; } },
  { id: 'starluck', tier: 5, name: ['Lucky Star', 'Bonne étoile'], desc: ['Rare koi appear more often.', 'Les koi rares apparaissent plus souvent.'], passive: (m, p) => { m.luck += 0.1 * p; } },
  { id: 'sovereign', tier: 5, name: ['Calm Sovereign', 'Souveraine paisible'], desc: ['Koi trust you and bond faster.', 'Les koi te font confiance et se lient plus vite.'], passive: (m, p) => { m.calm += 0.7; m.capture += 0.3 * p; } },
  { id: 'summon', tier: 5, name: ['Summoning', 'Invocation'], desc: ['Call a koi to your side.', 'Appelle une koi à tes côtés.'], active: { cd: 60, icon: 'summon', use: (h, p) => h.summon(0, 2 * p) } },

  // ---------------- tier 6 · mythic ----------------
  { id: 'eternity', tier: 6, name: ['Eternity', 'Éternité'], desc: ['Freeze time around you.', 'Fige le temps autour de toi.'], active: { cd: 20, icon: 'time', use: (h, p) => h.slowWorld(0.1, 5 + p) } },
  { id: 'celestial', tier: 6, name: ['Celestial Path', 'Chemin céleste'], desc: ['Teleport far away, next to a rare koi.', 'Se téléporte au loin, près d’une koi rare.'], active: { cd: 90, icon: 'warp', use: h => { h.warp(1600); h.summon(2, 3); } } },
  { id: 'miracle', tier: 6, name: ['Miracle', 'Miracle'], desc: ['Rare koi appear much more often.', 'Les koi rares apparaissent bien plus souvent.'], passive: (m, p) => { m.luck += 0.16 * p; } },
  { id: 'transcend', tier: 6, name: ['Transcendence', 'Transcendance'], desc: ['Faster, nimbler and kinder in every way.', 'Plus rapide, agile et douce en tout.'], passive: (m, p) => { m.speed += 0.4 * p; m.turn += 0.4 * p; m.capture += 0.4 * p; } },
  { id: 'wish', tier: 6, name: ['Wish', 'Vœu'], desc: ['Summon a Rare koi or better beside you.', 'Invoque une koi Rare ou mieux à tes côtés.'], active: { cd: 90, icon: 'summon', use: (h, p) => h.summon(2, 2 * p) } },
];

export const EFFECT_BY_ID = new Map(EFFECTS.map(e => [e.id, e]));

/** what a koi reaching level 10 can learn: within its rarity, not already its own, and nothing that only boosts EXP */
export function bonusPool(s: Species): Effect[] {
  const have = new Set(effectsOf(s).map(e => e.id));
  return EFFECTS.filter(e => e.tier <= Math.max(1, s.rarity) && !have.has(e.id) && !e.xp);
}

export const effectName = (e: Effect) => { const l = getLang(); return l === 'ja' ? JA_EFFECTS[e.id]?.[0] ?? e.name[0] : e.name[l === 'fr' ? 1 : 0]; };
export const effectDesc = (e: Effect) => { const l = getLang(); return l === 'ja' ? JA_EFFECTS[e.id]?.[1] ?? e.desc[0] : e.desc[l === 'fr' ? 1 : 0]; };

/** Number of effects per rarity: none for commons, 2 for legendary, 3 for mythic. */
const COUNT = [0, 1, 1, 1, 1, 2, 3];
const cache = new Map<string, Effect[]>();
export const effectCacheSize = () => cache.size;

/**
 * Deterministic effects of a species, favouring the strongest tiers it may use. A koi born in the
 * garden (since v1.18) takes its parents' skills first, those its rarity can hold (tier up to its
 * own), at most one active among them unless there is room to spare; the slots left over, if it has
 * more than its parents could give, are drawn as for any koi.
 */
export function effectsOf(s: Species): Effect[] {
  let out = cache.get(s.id);
  if (out) return out;
  out = [];
  const r = mulberry32(s.seed ^ 0x51ed27);
  const n = COUNT[s.rarity];
  let actives = 0;
  const parents = s.id[0] === 'd' ? parentsOf(s.id) : undefined;
  if (parents && n) {
    const got: Effect[] = [];
    for (const id of parents) for (const e of effectsOf(speciesById(id))) if (e.tier <= s.rarity && !got.includes(e)) got.push(e);
    // shuffled, then the second and later actives go last
    for (let i = got.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [got[i], got[j]] = [got[j], got[i]]; }
    const lead = got.find(e => e.active);
    got.sort((a, b) => +(!!a.active && a !== lead) - +(!!b.active && b !== lead));
    for (const e of got.slice(0, n)) { out.push(e); if (e.active) actives++; }
  }
  for (let i = out.length; i < n; i++) {
    // first effect from the koi's own tier, extras one tier below
    const tier = Math.max(1, s.rarity - (i === 0 ? 0 : 1));
    let pool = EFFECTS.filter(e => e.tier === tier && !out!.includes(e));
    if (actives >= 1 && out.length > 0) pool = pool.filter(e => !e.active).length ? pool.filter(e => !e.active) : pool;
    const e = pool[Math.floor(r() * pool.length)];
    if (!e) break;
    if (e.active) actives++;
    out.push(e);
  }
  if (cache.size > 1000) { cache.clear(); onCacheClear?.('effects'); }
  cache.set(s.id, out);
  return out;
}

export const effectPower = (s: Species, e: Effect, stars: number) => 1 + 0.2 * (s.rarity - e.tier) + 0.05 * stars;

export const describeMod = (x: number) => (x >= 0 ? '+' : '') + pct(x) + '%';
