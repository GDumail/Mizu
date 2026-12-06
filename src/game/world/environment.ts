import { clamp, hex, lerp, mix, smooth, type RGB } from '../../core/math';

/** Season cycle: 12 min stable, then 8 min slow transition into the next one. */
export const SEASON_HOLD = 12 * 60;
export const SEASON_SHIFT = 8 * 60;
export const SEASON_LEN = SEASON_HOLD + SEASON_SHIFT;
export const DAY_LEN = 16 * 60;

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
export type Season = (typeof SEASONS)[number];

export interface Palette {
  water: RGB;        // deep water tint over the floor
  waterAlpha: number;
  floorTint: RGB;
  pad: RGB;          // lily pad
  padDark: RGB;
  flower: RGB;
  padDensity: number;
  flowerChance: number;
  caustic: number;   // caustic strength
}

const P: Record<Season, Palette> = {
  spring: { water: hex('#2f9a96'), waterAlpha: 0.5, floorTint: hex('#c7d3a4'), pad: hex('#79b257'), padDark: hex('#4c7f3a'), flower: hex('#f4b8c8'), padDensity: 0.85, flowerChance: 0.35, caustic: 1 },
  summer: { water: hex('#1f9aa0'), waterAlpha: 0.46, floorTint: hex('#d8d2a0'), pad: hex('#5ea443'), padDark: hex('#38722f'), flower: hex('#fbe6ee'), padDensity: 1, flowerChance: 0.5, caustic: 1.25 },
  autumn: { water: hex('#4d7a70'), waterAlpha: 0.55, floorTint: hex('#c9b08a'), pad: hex('#b89a46'), padDark: hex('#86602e'), flower: hex('#e9c9a0'), padDensity: 0.7, flowerChance: 0.04, caustic: 0.8 },
  winter: { water: hex('#56808c'), waterAlpha: 0.6, floorTint: hex('#b9c2c4'), pad: hex('#7b9073'), padDark: hex('#56664f'), flower: hex('#ffffff'), padDensity: 0.32, flowerChance: 0, caustic: 0.55 },
};

export function mixPalette(a: Palette, b: Palette, t: number): Palette {
  return {
    water: mix(a.water, b.water, t), waterAlpha: lerp(a.waterAlpha, b.waterAlpha, t),
    floorTint: mix(a.floorTint, b.floorTint, t), pad: mix(a.pad, b.pad, t), padDark: mix(a.padDark, b.padDark, t),
    flower: mix(a.flower, b.flower, t), padDensity: lerp(a.padDensity, b.padDensity, t),
    flowerChance: lerp(a.flowerChance, b.flowerChance, t), caustic: lerp(a.caustic, b.caustic, t),
  };
}

// ---------------- weather ----------------

export interface Weather {
  rain: number; storm: number; cloud: number; fog: number;
  snow: number; sakura: number; leaves: number;
}
export type WeatherKind = 'clear' | 'cloudy' | 'drizzle' | 'rain' | 'storm' | 'fog' | 'snow' | 'sakura' | 'leaves' | 'blizzard';

const W = (o: Partial<Weather>): Weather => ({ rain: 0, storm: 0, cloud: 0, fog: 0, snow: 0, sakura: 0, leaves: 0, ...o });
export const WEATHERS: Record<WeatherKind, Weather> = {
  clear: W({}),
  cloudy: W({ cloud: 0.7 }),
  drizzle: W({ rain: 0.3, cloud: 0.5 }),
  rain: W({ rain: 0.75, cloud: 0.8 }),
  storm: W({ rain: 1, storm: 1, cloud: 1 }),
  fog: W({ fog: 0.85, cloud: 0.4 }),
  snow: W({ snow: 0.6, cloud: 0.5 }),
  blizzard: W({ snow: 1, cloud: 0.8, fog: 0.4 }),
  sakura: W({ sakura: 1 }),
  leaves: W({ leaves: 1, cloud: 0.2 }),
};

const SEASON_WEATHER: Record<Season, [WeatherKind, number][]> = {
  spring: [['clear', 3], ['sakura', 4], ['drizzle', 2], ['cloudy', 2], ['rain', 1]],
  summer: [['clear', 5], ['rain', 1], ['storm', 2], ['cloudy', 1]],
  autumn: [['clear', 2], ['leaves', 4], ['rain', 2], ['fog', 2], ['cloudy', 1]],
  winter: [['clear', 2], ['snow', 4], ['blizzard', 1], ['fog', 2], ['cloudy', 1]],
};

const lerpW = (a: Weather, b: Weather, t: number): Weather => {
  const o = { ...a };
  for (const k of Object.keys(o) as (keyof Weather)[]) o[k] = lerp(a[k], b[k], t);
  return o;
};

export interface EnvState {
  clock: number;          // total seconds of world time
  weatherFrom: WeatherKind;
  weatherTo: WeatherKind;
  weatherT: number;       // seconds into current weather
  weatherDur: number;
}

export function newEnv(): EnvState {
  return { clock: DAY_LEN * 0.3, weatherFrom: 'clear', weatherTo: 'clear', weatherT: 999, weatherDur: 200 };
}

const FADE = 40; // weather cross-fade (s)

/** Player-chosen locks from the settings: -1 / '' = automatic. */
export interface EnvLocks { season: number; weather: WeatherKind | ''; time: number }
/** Locked time of day per option: dawn, day, dusk, night (fraction of the day, 0 = midnight). */
export const LOCKED_DAY_T = [0.27, 0.5, 0.76, 0.02];
/** time-of-day option after the four locked ones: the pond follows the device's clock */
export const REAL_TIME = LOCKED_DAY_T.length;

/** the device's local time as a fraction of the day (0 = midnight) */
function clockT() {
  const d = new Date();
  return (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400;
}

export class Environment {
  s: EnvState;
  locks: EnvLocks = { season: -1, weather: '', time: -1 };
  private shownDayT = -1;
  palette!: Palette;
  weather!: Weather;
  season: Season = 'spring';
  seasonNext: Season = 'summer';
  seasonBlend = 0;
  dayT = 0;
  /** 0 = night, 1 = full day */
  daylight = 1;
  tint: RGB = [255, 255, 255];
  lightning = 0;
  private nextBolt = 3;
  private burst = 0;
  onThunder?: (strength: number) => void;
  onWeather?: (k: WeatherKind) => void;

  constructor(s: EnvState) { this.s = s; this.compute(); }

  update(dt: number) {
    const s = this.s;
    s.clock += dt;
    s.weatherT += dt;
    const lw = this.locks.weather;
    if (lw && s.weatherTo !== lw) this.forceWeather(lw);
    if (s.weatherT > s.weatherDur) { if (lw) s.weatherT = FADE; else this.rollWeather(); }
    this.compute(dt);
    // lightning
    this.lightning = Math.max(0, this.lightning - dt * 3.2);
    if (this.weather.storm > 0.5) {
      this.nextBolt -= dt;
      if (this.nextBolt <= 0) {
        this.lightning = 1;
        const str = 0.6 + Math.random() * 0.4;
        this.onThunder?.(str);
        // irregular storm rhythm: sometimes a quick double or triple strike, sometimes a long calm
        const r = Math.random();
        if (this.burst > 0) { this.burst--; this.nextBolt = 0.35 + Math.random() * 1.3; }
        else if (r < 0.3) { this.burst = Math.random() < 0.35 ? 2 : 1; this.nextBolt = 0.35 + Math.random() * 1.1; }
        else this.nextBolt = r < 0.7 ? 4 + Math.random() * 12 : 14 + Math.random() * 30;
      }
    }
  }

  private rollWeather() {
    const s = this.s;
    const list = SEASON_WEATHER[this.seasonBlend > 0.5 ? this.seasonNext : this.season];
    let total = 0;
    for (const [, w] of list) total += w;
    let r = Math.random() * total, pick: WeatherKind = 'clear';
    for (const [k, w] of list) { if ((r -= w) <= 0) { pick = k; break; } }
    s.weatherFrom = s.weatherTo;
    s.weatherTo = pick;
    s.weatherT = 0;
    s.weatherDur = 150 + Math.random() * 180;
    this.onWeather?.(pick);
  }

  /**
   * Benchmark: season, time of day (-1 = automatic) and weather set at once, with no glide, so
   * each stop of the tour is measured in its own conditions straight away.
   */
  benchSet(season: number, time: number, weather: WeatherKind) {
    this.locks = { season, time, weather: season < 0 ? this.locks.weather : weather };
    const s = this.s;
    s.weatherFrom = weather; s.weatherTo = weather; s.weatherT = FADE; s.weatherDur = 240;
    this.compute(0);
  }

  forceWeather(k: WeatherKind) {
    this.s.weatherFrom = this.s.weatherTo; this.s.weatherTo = k; this.s.weatherT = FADE - 8; this.s.weatherDur = 240; // chosen in the settings: arrives within ~8 s
  }

  /**
   * Recomputes palette, weather and light. With `dt` the result glides toward its target
   * (a few seconds), so changing a lock in the settings never snaps the scene.
   */
  compute(dt = 0) {
    const s = this.s;
    const L = this.locks;
    const cyc = s.clock % (SEASON_LEN * 4);
    let si = Math.floor(cyc / SEASON_LEN);
    const into = cyc - si * SEASON_LEN;
    let blend = into < SEASON_HOLD ? 0 : smooth((into - SEASON_HOLD) / SEASON_SHIFT);
    if (L.season >= 0) { si = L.season; blend = 0; }
    this.season = SEASONS[si];
    this.seasonNext = SEASONS[(si + 1) % 4];
    this.seasonBlend = blend;
    const palTarget = mixPalette(P[this.season], P[this.seasonNext], this.seasonBlend);
    const k = dt > 0 ? 1 - Math.exp(-dt * 1.2) : 1;
    this.palette = this.palette && k < 1 ? mixPalette(this.palette, palTarget, k) : palTarget;

    const wt = smooth(clamp(s.weatherT / FADE, 0, 1));
    const wTarget = lerpW(WEATHERS[s.weatherFrom], WEATHERS[s.weatherTo], wt);
    this.weather = this.weather && k < 1 ? lerpW(this.weather, wTarget, k) : wTarget;

    // day / night (a locked time of day is reached by gliding along the clock face)
    const realT = (s.clock % DAY_LEN) / DAY_LEN; // 0 = midnight
    const targetT = L.time === REAL_TIME ? clockT() : L.time >= 0 ? LOCKED_DAY_T[L.time] : realT;
    if (this.shownDayT < 0 || dt === 0) this.shownDayT = targetT;
    else {
      let d = targetT - this.shownDayT;
      d -= Math.round(d); // shortest way around the day
      this.shownDayT = (((this.shownDayT + d * (1 - Math.exp(-dt * 1.5))) % 1) + 1) % 1;
    }
    this.dayT = this.shownDayT;
    const sun = Math.sin((this.dayT - 0.25) * Math.PI * 2); // -1 midnight, 1 noon
    this.daylight = smooth(clamp(sun * 1.6 + 0.45, 0, 1));
    const dusk = clamp(1 - Math.abs(sun) * 3.2, 0, 1); // warm at sunrise/sunset
    const night: RGB = [92, 112, 168];
    const day: RGB = [255, 255, 255];
    const warm: RGB = [255, 196, 160];
    let t = mix(night, day, this.daylight);
    t = mix(t, warm, dusk * 0.55);
    const cloudDim = 1 - this.weather.cloud * 0.18 - this.weather.storm * 0.12;
    this.tint = [t[0] * cloudDim, t[1] * cloudDim, t[2] * cloudDim];
  }

  get weatherKind(): WeatherKind { return this.s.weatherTo; }
  /** 0..1 progress through the whole year, for the HUD dial */
  get yearT(): number {
    if (this.locks.season >= 0) return (this.locks.season + SEASON_HOLD / SEASON_LEN / 2) / 4;
    return (this.s.clock % (SEASON_LEN * 4)) / (SEASON_LEN * 4);
  }
}
