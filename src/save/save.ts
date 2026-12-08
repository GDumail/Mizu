import type { EnvState } from '../game/world/environment';
import type { Lang } from '../i18n';

/** One entry per befriended species. `uid` is the species id (see catalog). */
export interface OwnedKoi { uid: string; level: number; exp: number; stars: number; caught: number; fav?: boolean; bonus?: string /* level-10 effect id */ }

export interface Stats {
  dist: number;       // world units swum
  caught: number;     // koi befriended
  born: number;       // koi born in the garden
  med: number;        // seconds of meditation
  medBest: number;    // longest meditation, seconds
  jets: number;       // carrier currents ridden
  biomes: string[];   // areas discovered
  byBiome: Record<string, number>; // koi befriended per area
}

export interface Settings {
  lang: Lang | null;
  music: number; sfx: number; ambience: number;
  pixel: number; // 0 = auto
  haptics: boolean;
  /** frames held at 60 per second (otherwise as many as the screen shows: 90, 120...) */
  fps60?: boolean;
  lockSeason?: number;  // -1 auto, 0..3
  lockWeather?: string; // '' auto
  lockTime?: number;    // -1 auto, 0 dawn, 1 day, 2 dusk, 3 night, 4 the device's clock
  autoplay?: boolean;
  /** the koi's card in the top left corner (by default shown, but not on the desktop wallpaper) */
  koiCard?: boolean;
  /**
   * desktop wallpaper: what Wallpaper Engine's panel said last (volumes, time, season, weather, how
   * the koi swims), to apply only what changed there since: the settings sheet and the buttons on
   * the pond can change the same things, the last one wins
   */
  wpPanel?: Record<string, number | string>;
  /** desktop wallpaper: how the koi swims ('auto' alone, 'mouse' following it, 'both') */
  wpControl?: string;
  /** desktop wallpaper: fingerprint of the last save code taken from the panel */
  wpImported?: string;
}

export interface SaveData {
  v: 1;
  settings: Settings;
  koi: OwnedKoi[];
  active: string;
  env: EnvState | null;
  pos: { x: number; y: number };
  playTime: number;
  hints?: string[];   // one-time tips already shown
  /**
   * the personal garden: its koi, and eggs ripening. They hatch at `due` (the clock, ms; before v1.15
   * at `at` seconds of play); `luck`: the luck passives when they were laid
   */
  garden?: { koi: string[]; eggs?: { pair: [string, string]; at: number; due?: number; seed: number; luck?: number } };
  /** koi born in the garden, with their parents (their look is inherited) */
  bred?: Record<string, [string, string]>;
  /** zen statistics */
  stats?: Stats;
}

const KEY = 'mizu.save.v1';
/**
 * The collection is stored apart (it can hold thousands of koi): the rest of the save is small and
 * written every few seconds, the collection only when it changed, compactly, in the browser's idle
 * time. Writing it all every five seconds (over a megabyte of text for ten thousand koi) froze the
 * game for a few frames, then again when the memory was reclaimed.
 */
const KEY_KOI = 'mizu.save.v1.koi';
type KoiRow = [string, number, number, number, number, number, string?];
const toRow = (k: OwnedKoi): KoiRow => k.bonus ? [k.uid, k.level, k.exp, k.stars, k.caught, k.fav ? 1 : 0, k.bonus] : [k.uid, k.level, k.exp, k.stars, k.caught, k.fav ? 1 : 0];
const fromRow = (r: KoiRow): OwnedKoi => {
  const k: OwnedKoi = { uid: r[0], level: r[1], exp: r[2], stars: r[3], caught: r[4] };
  if (r[5]) k.fav = true;
  if (r[6]) k.bonus = r[6];
  return k;
};
const STARTER = 's000'; // plain Kohaku, see catalog STARTER_ID

export function defaultSave(): SaveData {
  return {
    v: 1,
    settings: { lang: null, music: 0.7, sfx: 0.8, ambience: 1, pixel: 0, haptics: true },
    koi: [{ uid: STARTER, level: 1, exp: 0, stars: 0, caught: 0 }],
    active: STARTER,
    env: null,
    pos: { x: 0, y: 0 },
    playTime: 0,
  };
}

export function load(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultSave();
    const d = JSON.parse(raw) as Partial<SaveData> & { split?: number };
    if (d.split) {
      // the collection lives under its own key (saves before v1.19.1 held it inline)
      const k = JSON.parse(localStorage.getItem(KEY_KOI) ?? 'null') as { koi: KoiRow[]; bred?: SaveData['bred'] } | null;
      if (k) { d.koi = k.koi.map(fromRow); if (k.bred) d.bred = k.bred; }
      delete d.split;
    }
    return migrate(d);
  } catch { return defaultSave(); }
}

function migrate(d: Partial<SaveData>): SaveData {
  const def = defaultSave();
  const out = { ...def, ...d, settings: { ...def.settings, ...(d.settings ?? {}) } } as SaveData;
  if (!out.koi?.length) { out.koi = def.koi; out.active = def.active; }
  // v0.0.1 saves stored the starter as { uid: 'starter', variety, seed }
  for (const k of out.koi) {
    if (k.uid === 'starter') { if (out.active === 'starter') out.active = STARTER; k.uid = STARTER; }
    k.caught ??= 0; k.stars ??= 0;
    if (k.level > 10) { k.level = 10; k.exp = 0; } // level cap introduced in v0.2.0
  }
  // ambience now defaults to the maximum; bump saves that still had the old untouched default
  if (out.settings.ambience === 0.7) out.settings.ambience = 1;
  if (!out.koi.some(k => k.uid === out.active)) out.active = out.koi[0].uid;
  return out;
}

let readOnly = false;
/** A second copy of the game sharing the same storage (a wallpaper on another screen) plays without saving. */
export function setReadOnly(on: boolean) { readOnly = on; }

let koiWritten: { of: SaveData; sig: number } | null = null;
let koiTodo: SaveData | null = null;

/** a cheap signature of the collection: changes when a koi is added, levels, gains exp or stars... */
function koiSig(d: SaveData) {
  let h = d.koi.length * 7919 + Object.keys(d.bred ?? {}).length;
  for (const k of d.koi) {
    h = (Math.imul(h, 31) + k.level * 97 + Math.round(k.exp * 100) + k.stars * 13 + (k.fav ? 17 : 0) + (k.bonus?.length ?? 0) + k.caught % 100003) | 0;
    h = (Math.imul(h, 31) + k.uid.charCodeAt(k.uid.length - 1) + k.uid.length) | 0;
  }
  return h;
}

function writeKoi(d: SaveData) {
  koiTodo = null;
  if (readOnly) return;
  try {
    localStorage.setItem(KEY_KOI, JSON.stringify({ koi: d.koi.map(toRow), bred: d.bred }));
    koiWritten = { of: d, sig: koiSig(d) };
  } catch { /* storage unavailable */ }
}

/**
 * Saves. The small part at once; the collection only if it changed since it was last written: in
 * idle time, or at once with `now` (the page is going away) or the first time.
 */
export function persist(d: SaveData, now = false) {
  if (readOnly) return;
  const fresh = !koiWritten || koiWritten.of !== d;
  if (fresh || koiSig(d) !== koiWritten!.sig) {
    if (fresh || now) writeKoi(d); // first write: before the rest no longer holds the collection
    else if (!koiTodo) {
      koiTodo = d;
      const run = () => { if (koiTodo) writeKoi(koiTodo); };
      if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 2000 }); else setTimeout(run, 300);
    }
  } else if (koiTodo && now) writeKoi(koiTodo);
  if (!koiWritten) return; // never drop the collection from the main save before it is stored apart
  const { koi: _k, bred: _b, ...rest } = d;
  try { localStorage.setItem(KEY, JSON.stringify({ ...rest, split: 1 })); } catch { /* storage unavailable */ }
}

/** a short fingerprint of a text (to recognise a save code already taken) */
export function fingerprint(s: string) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + ':' + s.length;
}

const enc = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const dec = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), c => c.charCodeAt(0)));

export function exportCode(d: SaveData): string {
  return 'MIZU1:' + enc(JSON.stringify(d));
}

export function importCode(code: string): SaveData | null {
  try {
    const c = code.trim();
    if (!c.startsWith('MIZU1:')) return null;
    const d = JSON.parse(dec(c.slice(6)));
    if (!d || d.v !== 1 || !Array.isArray(d.koi)) return null;
    return migrate(d);
  } catch { return null; }
}

export function wipe() {
  koiWritten = null; koiTodo = null;
  try { localStorage.removeItem(KEY); localStorage.removeItem(KEY_KOI); } catch { /* ignore */ }
}
