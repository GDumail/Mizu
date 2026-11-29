/**
 * Benchmark mode: the koi tours every area of the pond in every season, at every time of day and
 * in every weather, and the cost of each stop is measured. The result is one file that says
 * exactly where the game is heavy on this device.
 *
 * During the tour the game is in a neutral state: the pilot only explores (no koi befriended, no
 * ability used), nothing is saved, and the quality is held at its highest so every stop is
 * measured the same way. Everything is put back as it was at the end (or when stopped).
 */
import { diag } from '../core/diag';
import type { Game } from './game';
import { BIOMES, biomeAt, type BiomeId, type BiomeW } from './world/biomes';
import { SEASONS, type EnvLocks, type WeatherKind } from './world/environment';

type Row = Record<string, unknown>;

export interface BenchStop { biome: BiomeId; season: number; time: number; weather: WeatherKind; x: number; y: number }

/** every weather, spread over the stops so each area meets several of them */
const WEATHER_ORDER: WeatherKind[] = ['clear', 'rain', 'snow', 'fog', 'storm', 'sakura', 'cloudy', 'blizzard', 'leaves', 'drizzle'];
/** seconds to let a stop settle after arriving (floor streaming, koi appearing), then to measure it */
const SETTLE = 1.5, MEASURE = 4;

const r2 = (v: number) => Math.round(v * 100) / 100;
const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * The most typical spot of each area near the start: a point well inside it (the area is still
 * there all around, so the zoomed-out view shows little else), the closest one when several are.
 */
export function findAreas(x0: number, y0: number): Map<BiomeId, { x: number; y: number; w: number }> {
  const best = new Map<BiomeId, { x: number; y: number; w: number; d: number }>();
  const w = {} as BiomeW, ring = {} as BiomeW;
  const STEP = 260, R = 120, RING = 480; // ~31 km around the start
  for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
    const x = x0 + i * STEP, y = y0 + j * STEP;
    biomeAt(x, y, w);
    const d = Math.hypot(i, j);
    for (const b of BIOMES) {
      if (w[b] < 0.9) continue;
      // how much of the area is around it
      let around = w[b];
      for (let k = 0; k < 6; k++) around += biomeAt(x + Math.cos(k * 1.047) * RING, y + Math.sin(k * 1.047) * RING, ring)[b];
      around /= 7;
      const cur = best.get(b);
      if (!cur || around > cur.w + 0.03 || (around > cur.w - 0.03 && d < cur.d)) best.set(b, { x, y, w: around, d });
    }
  }
  return new Map([...best].map(([b, p]) => [b, { x: p.x, y: p.y, w: r2(p.w) }]));
}

export class Bench {
  stops: BenchStop[] = [];
  missing: BiomeId[] = [];
  i = -1;
  private phase: 'warp' | 'settle' | 'measure' = 'warp';
  private t = 0;
  private results: Row[] = [];
  private t0 = 0;
  // what is put back at the end
  private before!: { locks: EnvLocks; autoplay: boolean; quality: number; x: number; y: number; weather: WeatherKind };
  // the stop being measured
  private n = 0; private dtSum = 0; private dtMax = 0; private costs: number[] = [];
  private parts: Record<string, number> = {}; private peaks: Record<string, number> = {};
  private totals0: Record<string, number> = {};
  private biomes: Record<string, number> = {};
  private npcs = 0; private particles = 0;

  /** called on each stop (index, total, stop) and when done (the file's text, or null if stopped) */
  onStop?: (i: number, total: number, s: BenchStop) => void;
  onDone?: (text: string | null) => void;

  constructor(private game: Game) {}

  get running() { return this.i >= 0; }
  /** seconds left, roughly */
  get remaining() { return Math.max(0, (this.stops.length - this.i) * (SETTLE + MEASURE + 1.2) - this.t); }

  start() {
    const g = this.game, p = g.player.body;
    this.before = { locks: { ...g.env.locks }, autoplay: g.autoplay, quality: g.quality, x: p.x, y: p.y, weather: g.env.s.weatherTo };
    this.stops = []; this.results = []; this.i = -1; this.phase = 'warp';
    const areas = findAreas(p.x, p.y);
    this.missing = BIOMES.filter(b => !areas.has(b));
    let k = 0;
    for (const b of BIOMES) {
      const a = areas.get(b);
      if (!a) continue;
      // the four seasons, each at another time of day, so every area is seen at dawn, day, dusk and night
      for (let s = 0; s < 4; s++) this.stops.push({ biome: b, season: s, time: (s + BIOMES.indexOf(b)) % 4, weather: WEATHER_ORDER[k++ % WEATHER_ORDER.length], x: a.x, y: a.y });
    }
    diag.event('bench', { stops: this.stops.length, missing: this.missing.length ? this.missing : undefined });
    g.benchMode = true;
    g.autoplay = true;
    if (g.quality !== 2) { g.quality = 2; g.resize(); g.particles.cap = 600; }
    this.t0 = performance.now();
    this.next();
  }

  /** stops the tour early: everything is put back, nothing is written */
  stop() {
    if (!this.running) return;
    diag.event('benchStop', { at: this.i });
    this.restore();
    this.onDone?.(null);
  }

  private restore() {
    const g = this.game, b = this.before;
    this.i = -1;
    g.benchMode = false;
    g.autoplay = b.autoplay;
    g.env.benchSet(-1, -1, b.weather);
    g.env.locks = b.locks;
    if (g.quality !== b.quality) { g.quality = b.quality; g.resize(); g.particles.cap = g.quality ? 600 : 250; }
    g.benchWarp(b.x, b.y);
  }

  private next() {
    if (this.phase === 'measure' && this.i >= 0) this.record();
    this.i++;
    if (this.i >= this.stops.length) { this.finish(); return; }
    const s = this.stops[this.i], g = this.game;
    g.env.benchSet(s.season, s.time, s.weather);
    g.benchWarp(s.x, s.y);
    this.phase = 'warp'; this.t = 0;
    this.onStop?.(this.i, this.stops.length, s);
  }

  /** each frame, after it was drawn: `dtMs` the real interval, `costMs` the work it took */
  frame(dt: number, dtMs: number, costMs: number) {
    const g = this.game;
    if (!this.running || g.paused) return; // a menu opened over the tour: wait
    this.t += dt;
    if (this.phase === 'warp') {
      if (!g.teleporting) { this.phase = 'settle'; this.t = 0; }
      else if (this.t > 6) { this.phase = 'settle'; this.t = 0; } // never stuck
      return;
    }
    if (this.phase === 'settle') {
      if (this.t < SETTLE) return;
      this.phase = 'measure'; this.t = 0;
      this.n = 0; this.dtSum = 0; this.dtMax = 0; this.costs = []; this.parts = {}; this.peaks = {}; this.biomes = {};
      this.npcs = 0; this.particles = 0;
      this.totals0 = diag.totalsCopy();
      return;
    }
    this.n++;
    this.dtSum += dtMs; this.dtMax = Math.max(this.dtMax, dtMs);
    this.costs.push(costMs);
    const fp = diag.frameParts;
    for (const k in fp) {
      this.parts[k] = (this.parts[k] ?? 0) + fp[k];
      if (fp[k] > (this.peaks[k] ?? 0)) this.peaks[k] = fp[k];
    }
    this.biomes[g.biome] = (this.biomes[g.biome] ?? 0) + 1;
    this.npcs += g.npcs.length; this.particles += g.particles.list.length;
    if (this.t >= MEASURE) this.next();
  }

  private record() {
    const s = this.stops[this.i], n = Math.max(1, this.n);
    const sorted = [...this.costs].sort((a, b) => a - b);
    const pct = (q: number) => sorted.length ? r1(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]) : 0;
    const parts: Row = {}, peaks: Row = {};
    for (const [k, v] of Object.entries(this.parts).sort((a, b) => b[1] - a[1])) if (v / n >= 0.05) parts[k] = r2(v / n);
    for (const [k, v] of Object.entries(this.peaks).sort((a, b) => b[1] - a[1])) if (v >= 4) peaks[k] = r1(v);
    const tot = diag.totalsCopy(), counts: Row = {};
    for (const k in tot) { const d = tot[k] - (this.totals0[k] ?? 0); if (d > 0) counts[k] = r1(d); }
    const seen = Object.entries(this.biomes).sort((a, b) => b[1] - a[1])[0]?.[0];
    const g = this.game;
    this.results.push({
      i: this.i, biome: s.biome, seen: seen !== s.biome ? seen : undefined,
      season: SEASONS[s.season], time: ['dawn', 'day', 'dusk', 'night'][s.time], weather: s.weather,
      fps: r1(this.n * 1000 / Math.max(1, this.dtSum)), dtMax: r1(this.dtMax),
      cost: { avg: r2(this.costs.reduce((a, b) => a + b, 0) / n), p50: pct(0.5), p95: pct(0.95), max: pct(1) },
      slow: this.costs.filter(c => c > 25).length || undefined,
      parts, peaks: Object.keys(peaks).length ? peaks : undefined,
      counts: Object.keys(counts).length ? counts : undefined,
      npcs: r1(this.npcs / n), particles: Math.round(this.particles / n), view: `${g.view.w}x${g.view.h}`, zoom: r2(g.zoom),
    });
  }

  private finish() {
    // a digest: the heaviest stops, the average cost of each part per area and over the whole tour
    const res = this.results;
    const byBiome: Record<string, { n: number; cost: number; p95: number; parts: Record<string, number> }> = {};
    const all: Record<string, number> = {};
    for (const r of res) {
      const b = (byBiome[r.biome as string] ??= { n: 0, cost: 0, p95: 0, parts: {} });
      const c = r.cost as { avg: number; p95: number };
      b.n++; b.cost += c.avg; b.p95 = Math.max(b.p95, c.p95);
      for (const [k, v] of Object.entries(r.parts as Record<string, number>)) { b.parts[k] = (b.parts[k] ?? 0) + v; all[k] = (all[k] ?? 0) + v / res.length; }
    }
    const areas = Object.fromEntries(Object.entries(byBiome).sort((a, b) => b[1].cost / b[1].n - a[1].cost / a[1].n).map(([k, b]) => [k, {
      cost: r2(b.cost / b.n), p95: b.p95,
      top: Object.fromEntries(Object.entries(b.parts).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([p, v]) => [p, r2(v / b.n)])),
    }]));
    const worst = [...res].sort((a, b) => (b.cost as { p95: number }).p95 - (a.cost as { p95: number }).p95).slice(0, 10)
      .map(r => `${r.biome} ${r.season} ${r.time} ${r.weather}: p95 ${(r.cost as { p95: number }).p95} ms`);
    const summary = {
      duration: Math.round((performance.now() - this.t0) / 1000), stops: res.length, missing: this.missing.length ? this.missing : undefined,
      parts: Object.fromEntries(Object.entries(all).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, r2(v)])),
      areas, worst,
    };
    diag.event('benchDone', { stops: res.length });
    const list = res.map(r => '    ' + JSON.stringify(r)).join(',\n');
    const text = '{\n  "benchmark": ' + JSON.stringify(summary) + ',\n  "stops": [\n' + list + '\n  ],\n  "journal": ' + diag.text().replace(/\n/g, '\n  ').trimEnd() + '\n}\n';
    this.restore();
    this.onDone?.(text);
  }
}
