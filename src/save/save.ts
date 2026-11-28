import type { EnvState } from '../game/world/environment';
import type { Lang } from '../i18n';

export interface OwnedKoi { uid: string; variety: string; seed: number; level: number; exp: number; stars: number }

export interface Settings {
  lang: Lang | null;
  music: number; sfx: number; ambience: number;
  pixel: number; // 0 = auto
  haptics: boolean;
}

export interface SaveData {
  v: 1;
  settings: Settings;
  koi: OwnedKoi[];
  active: string;
  env: EnvState | null;
  pos: { x: number; y: number };
  playTime: number;
}

const KEY = 'mizu.save.v1';

export function defaultSave(): SaveData {
  return {
    v: 1,
    settings: { lang: null, music: 0.7, sfx: 0.8, ambience: 0.7, pixel: 0, haptics: true },
    koi: [{ uid: 'starter', variety: 'kohaku', seed: 7, level: 1, exp: 0, stars: 0 }],
    active: 'starter',
    env: null,
    pos: { x: 0, y: 0 },
    playTime: 0,
  };
}

export function load(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultSave();
    return migrate(JSON.parse(raw));
  } catch { return defaultSave(); }
}

function migrate(d: Partial<SaveData>): SaveData {
  const def = defaultSave();
  const out = { ...def, ...d, settings: { ...def.settings, ...(d.settings ?? {}) } } as SaveData;
  if (!out.koi?.length) { out.koi = def.koi; out.active = def.active; }
  return out;
}

export function persist(d: SaveData) {
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* storage unavailable */ }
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

export function wipe() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }
