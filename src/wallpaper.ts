import project from '../wallpaper/project.json';

/**
 * Mizu as a Wallpaper Engine wallpaper (`npm run build:wallpaper`; in development, add `?wallpaper`
 * to the address). The koi swims on its own, follows the mouse, or both; the game's interface stays
 * hidden unless asked for, and the options come from Wallpaper Engine's panel (described in
 * wallpaper/project.json, whose values are also the defaults here) instead of the settings sheet.
 */
export const WALLPAPER = import.meta.env.MODE === 'wallpaper' || (import.meta.env.DEV && new URLSearchParams(location.search).has('wallpaper'));

export type Control = 'auto' | 'mouse' | 'both';

export interface WallpaperOptions {
  control: Control;
  ui: boolean;
  /** the collection button on the pond (when the rest of the interface is hidden) */
  collection: boolean;
  /** -1 cycle, 0..3 locked, 4 the device's clock */
  time: number;
  /** -1 cycle, 0..3 locked */
  season: number;
  /** '' changing */
  weather: string;
  /** 0..1 (0 when switched off) */
  music: number; ambience: number; sfx: number;
}

export interface WallpaperHooks {
  options(o: WallpaperOptions): void;
  /** the frame rate chosen in Wallpaper Engine's settings */
  fps(n: number): void;
  paused(on: boolean): void;
}

function read(v: Record<string, unknown>): WallpaperOptions {
  const num = (k: string, def: number) => (Number.isFinite(Number(v[k])) ? Number(v[k]) : def);
  const control = String(v.control) as Control;
  const music = v.musicon !== false, sounds = v.soundon !== false;
  return {
    control: control === 'auto' || control === 'mouse' ? control : 'both',
    ui: v.ui === true,
    collection: v.collection !== false,
    time: num('time', -1), season: num('season', -1),
    weather: v.weather && v.weather !== 'auto' ? String(v.weather) : '',
    music: music ? num('music', 0) / 100 : 0,
    ambience: sounds ? num('ambience', 0) / 100 : 0,
    sfx: sounds ? num('sfx', 0) / 100 : 0,
  };
}

/**
 * Applies the defaults at once, then listens to Wallpaper Engine's panel: it sends every option
 * when the wallpaper loads, then only the ones changed.
 */
export function listenWallpaper(h: WallpaperHooks) {
  const props: Record<string, { value: unknown }> = project.general.properties;
  const values: Record<string, unknown> = Object.fromEntries(Object.entries(props).map(([k, p]) => [k, p.value]));
  (window as unknown as { wallpaperPropertyListener: object }).wallpaperPropertyListener = {
    applyUserProperties(p: Record<string, { value?: unknown } | undefined>) {
      for (const [k, o] of Object.entries(p)) if (o && 'value' in o) values[k] = o.value;
      h.options(read(values));
    },
    applyGeneralProperties(p: { fps?: number }) {
      if (typeof p.fps === 'number' && p.fps > 0) h.fps(p.fps);
    },
    setPaused(on: boolean) { h.paused(on); },
  };
  h.options(read(values));
}
