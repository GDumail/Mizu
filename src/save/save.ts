import type { EnvState } from '../game/world/environment';
import type { Lang } from '../i18n';
import { bucketOf, BUCKETS, clearBuckets, loadRows, putBuckets, type KoiRow } from './koistore';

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
   * at `at` seconds of play); `luck`: the luck passives when they were laid; `last`: the last koi born there; `biome`: the biome it looks like
   */
  garden?: { koi: string[]; last?: string; biome?: string; eggs?: { pair: [string, string]; at: number; due?: number; seed: number; luck?: number } };
  /** koi born in the garden, with their parents (their look is inherited) */
  bred?: Record<string, [string, string]>;
  /** zen statistics */
  stats?: Stats;
}

const KEY = 'mizu.save.v1';
/**
 * Where the collection lives. Since v1.22 in IndexedDB, in buckets (see koistore.ts): a capture
 * writes its koi's bucket only, whatever the size of the collection. Before, in localStorage under
 * KEY_KOI (v1.20-1.21, kept as the fallback when IndexedDB is unavailable), and inline in the main
 * save before that. The main save (settings, position, garden...) stays small, in localStorage.
 */
const KEY_KOI = 'mizu.save.v1.koi';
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

/** the save, with its collection (read from IndexedDB, or where older versions kept it) */
export async function load(): Promise<SaveData> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultSave();
    const d = JSON.parse(raw) as Partial<SaveData> & { split?: number };
    const inDb = d.split === 2;
    if (inDb) {
      const rows = await loadRows();
      if (rows?.length) d.koi = rows.map(fromRow);
    }
    if (d.split && !d.koi) {
      // v1.20-1.21 (or no IndexedDB here): the collection under its own localStorage key
      const k = JSON.parse(localStorage.getItem(KEY_KOI) ?? 'null') as { koi: KoiRow[]; bred?: SaveData['bred'] } | null;
      if (k) { d.koi = k.koi.map(fromRow); if (k.bred && !d.bred) d.bred = k.bred; }
    }
    delete d.split;
    const out = migrate(d);
    // what is in storage now: a save that came from IndexedDB needs no rewrite
    if (inDb && d.koi) { adopt(out); ready = true; }
    return out;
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

// ---- the collection's storage ----
/** the save whose collection is in IndexedDB, how many of its koi are stored, and its buckets */
let stored: SaveData | null = null;
let storedN = 0;
let buckets: OwnedKoi[][] = [];
/** buckets changed since they were last written */
const dirty = new Set<number>();
let flushing = false;
/** the collection in IndexedDB is complete (the main save may say so) */
let ready = false;
let fallback = false; // no IndexedDB here: the whole collection in localStorage, as before

/** this save's collection is the one stored: sort its koi into their buckets */
function adopt(d: SaveData) {
  stored = d; storedN = d.koi.length; dirty.clear();
  buckets = Array.from({ length: BUCKETS }, () => []);
  for (const k of d.koi) buckets[bucketOf(k.uid)].push(k);
}

/** a koi of the collection changed (level, exp, stars, favourite...): it is written with the next save */
export function touchKoi(k: OwnedKoi) { dirty.add(bucketOf(k.uid)); }

/**
 * Finds a koi of the collection by id. The index is built in the background, a slice at a time
 * (a million koi at once would hold a frame for half a second); until it is ready, a plain search.
 */
const indexes = new WeakMap<OwnedKoi[], { map: Map<string, OwnedKoi>; n: number; busy: boolean }>();
export function findKoi(d: SaveData, uid: string): OwnedKoi | undefined {
  let ix = indexes.get(d.koi);
  if (!ix) { ix = { map: new Map(), n: 0, busy: false }; indexes.set(d.koi, ix); }
  const list = d.koi;
  if (list.length - ix.n < 2000) {
    // koi are only ever added at the end: index the new ones
    for (; ix.n < list.length; ix.n++) ix.map.set(list[ix.n].uid, list[ix.n]);
    return ix.map.get(uid);
  }
  if (!ix.busy) {
    ix.busy = true;
    const x = ix;
    const step = () => {
      const end = Math.min(list.length, x.n + 40000);
      for (; x.n < end; x.n++) x.map.set(list[x.n].uid, list[x.n]);
      if (x.n < list.length) setTimeout(step, 0); else x.busy = false;
    };
    setTimeout(step, 0);
  }
  return ix.map.get(uid) ?? list.find(k => k.uid === uid);
}

function writeMain(d: SaveData, split: number) {
  const { koi: _k, bred: _b, ...rest } = d;
  try { localStorage.setItem(KEY, JSON.stringify({ ...rest, bred: d.bred, split })); } catch { /* storage unavailable */ }
}

function legacyKoi(d: SaveData) {
  try { localStorage.setItem(KEY_KOI, JSON.stringify({ koi: d.koi.map(toRow), bred: d.bred })); } catch { /* full */ }
}

/**
 * Saves. The small part at once (localStorage); in the collection, only the buckets holding koi
 * added or changed since the last save (IndexedDB, in the background). A new save (first launch
 * with this version, a save imported) is stored whole first; the main save says where the
 * collection is only once it is safely there.
 */
export function persist(d: SaveData, now = false) {
  if (readOnly) return;
  if (fallback) { legacyKoi(d); writeMain(d, 1); return; }
  if (stored !== d) {
    // a whole collection to store: until it is, the main save keeps pointing to the old copy
    const mine = d;
    adopt(d); ready = false;
    putBuckets(buckets.map((b, i) => [i, b.map(toRow)] as [number, KoiRow[]]), true).then(ok => {
      if (stored !== mine) return;
      if (!ok) { fallback = true; persist(mine, true); return; }
      ready = true;
      writeMain(mine, 2);
      try { localStorage.removeItem(KEY_KOI); } catch { /* ignore */ }
    });
    return;
  }
  for (; storedN < d.koi.length; storedN++) {
    const k = d.koi[storedN], b = bucketOf(k.uid);
    buckets[b].push(k);
    dirty.add(b);
  }
  if (ready) writeMain(d, 2);
  // (not while a whole collection is still being stored: its slices would overwrite these buckets)
  if (ready && dirty.size && (!flushing || now)) {
    flushing = true;
    const blocks = [...dirty].map(b => [b, buckets[b].map(toRow)] as [number, KoiRow[]]);
    dirty.clear();
    putBuckets(blocks).then(ok => { flushing = false; if (!ok) { fallback = true; persist(d, true); } });
  }
}

/** a short fingerprint of a text (to recognise a save code already taken) */
export function fingerprint(s: string) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + ':' + s.length;
}

const enc = (s: string) => {
  // in slices: spreading millions of bytes into one call overflows the stack
  const b = new TextEncoder().encode(s);
  let out = '';
  for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(out);
};
const dec = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), c => c.charCodeAt(0)));

export function exportCode(d: SaveData): string {
  // the collection as compact rows (read back by importCode)
  const { koi, ...rest } = d;
  return 'MIZU1:' + enc(JSON.stringify({ ...rest, koi: [], rows: koi.map(toRow) }));
}

export function importCode(code: string): SaveData | null {
  try {
    const c = code.trim();
    if (!c.startsWith('MIZU1:')) return null;
    const d = JSON.parse(dec(c.slice(6)));
    if (!d || d.v !== 1 || !Array.isArray(d.koi)) return null;
    if (Array.isArray(d.rows)) { d.koi = (d.rows as KoiRow[]).map(fromRow); delete d.rows; }
    return migrate(d);
  } catch { return null; }
}

export function wipe() {
  stored = null; storedN = 0; dirty.clear(); ready = false; buckets = [];
  clearBuckets();
  try { localStorage.removeItem(KEY); localStorage.removeItem(KEY_KOI); } catch { /* ignore */ }
}
