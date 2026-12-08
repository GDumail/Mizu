/**
 * Diagnostic journal: a light recorder, always on, of how the game runs on this device, so a
 * problem can be studied afterwards. The player exports it (the small journal mark beside the
 * version, at the bottom of the settings) as a file and sends it.
 *
 * - every second: frame rate, frame intervals and janks, the cost of each part of the frame
 *   (averaged), work done between frames (floor chunks arriving), and a snapshot of the game state;
 * - every slow frame in detail: the cost of each part of that very frame and what happened in it;
 * - notable events: captures, abilities, held time, teleports, biomes, quality steps, long tasks,
 *   errors, the app going to the background...
 *
 * - every minute, for 24 hours: a digest of that minute (frame rate, cost of each part), the
 *   browser resources held (canvases and their pixel memory, audio nodes, timers, listeners, DOM,
 *   animations: see probe.ts), the size of every collection in the game, what was loaded and why,
 *   and a fixed little benchmark (to tell a slower device from more work);
 * - every load: what was built or dropped (floor chunks, decor tiles, crowns, lily pads...), when
 *   and why, the last few thousand in detail and all of them counted per minute.
 *
 * Seconds and slow frames: the last ~15 minutes. Nothing personal is recorded (no save content, no
 * position history beyond the per-second snapshot).
 */
import { installProbes, microBench, sizes, snapshot } from './probe';

declare const __APP_VERSION__: string;

type Row = Record<string, unknown>;

class Ring<T> {
  private a: T[] = [];
  constructor(private max: number) {}
  push(v: T) { this.a.push(v); if (this.a.length > this.max) this.a.splice(0, this.a.length - this.max); }
  get list() { return this.a; }
  get length() { return this.a.length; }
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r1 = (v: number) => Math.round(v * 10) / 10;

class Diag {
  private t0 = performance.now();
  private secs = new Ring<Row>(900);
  private events = new Ring<Row>(1500);
  private early: Row[] = []; // the first events since launch, never dropped
  private slow = new Ring<Row>(300);
  private minutes = new Ring<Row>(1440);
  private loads = new Ring<Row>(4000);
  private loadsMin: Record<string, number> = {};
  private loadsAll: Record<string, number> = {};
  private roots: Record<string, unknown> = {};
  private gauges: Record<string, () => number> = {};
  // the minute being summed up
  private minT = performance.now();
  private minFps: number[] = [];
  private minCost = 0; private minFrames = 0; private minJank = 0; private minHidden = 0;
  private minParts: Record<string, number> = {};
  private minCounts: Record<string, number> = {};

  // the frame being measured
  private lapT = 0;
  private parts: Record<string, number> = {};
  private frameEv: string[] = [];
  // the second being summed up
  private secT = performance.now();
  private frames = 0;
  private dtSum = 0; private dtMax = 0;
  private costSum = 0; private costMax = 0;
  private j33 = 0; private j50 = 0;
  private partSum: Record<string, number> = {};
  private partMax: Record<string, number> = {};
  private counts: Record<string, number> = {};
  private totals: Record<string, number> = {};

  /** what the game looks like right now (filled in by the game) */
  state: () => Row = () => ({});

  /** seconds since launch */
  time() { return r1((performance.now() - this.t0) / 1000); }

  event(kind: string, data?: Row) {
    const e = { t: this.time(), k: kind, ...data };
    if (this.early.length < 300) this.early.push(e); else this.events.push(e);
    this.frameEv.push(kind);
  }

  /**
   * Something was loaded, built or dropped: `kind` what (chunk, tile, crown, pad...), `why` the
   * reason (view, prefetch, stale, evict...). Counted per minute, and the last ones kept in detail.
   */
  load(kind: string, why: string, data?: Row) {
    const k = kind + '.' + why;
    this.loadsMin[k] = (this.loadsMin[k] ?? 0) + 1;
    this.loadsAll[k] = (this.loadsAll[k] ?? 0) + 1;
    this.loads.push({ t: this.time(), what: k, ...data });
  }

  /** objects whose arrays, maps and sets are measured every minute (to spot what keeps growing) */
  root(name: string, o: unknown) { this.roots[name] = o; }
  /** a number read every minute (e.g. the size of a module-level cache) */
  gauge(name: string, read: () => number) { this.gauges[name] = read; }

  /** counts something per second (and in total), e.g. floor chunks built on the main thread */
  count(name: string, n = 1) {
    this.counts[name] = (this.counts[name] ?? 0) + n;
    this.totals[name] = (this.totals[name] ?? 0) + n;
  }

  /** the cost of each part of the frame just measured (ms) */
  get frameParts(): Readonly<Record<string, number>> { return this.parts; }
  /** everything counted since launch */
  totalsCopy() { return { ...this.totals }; }

  /** start of a frame */
  begin() {
    this.parts = {};
    this.frameEv = [];
    this.lapT = performance.now();
  }

  /** the time since the previous lap belongs to `name` */
  lap(name: string) {
    const now = performance.now();
    this.parts[name] = (this.parts[name] ?? 0) + now - this.lapT;
    this.lapT = now;
  }

  /** end of a frame: `dt` is the real interval since the previous frame, `cost` our own work (ms) */
  end(dtMs: number, costMs: number) {
    this.frames++;
    this.dtSum += dtMs; this.dtMax = Math.max(this.dtMax, dtMs);
    this.costSum += costMs; this.costMax = Math.max(this.costMax, costMs);
    if (dtMs > 33.4) this.j33++;
    if (dtMs > 50) this.j50++;
    for (const k in this.parts) {
      const v = this.parts[k];
      this.partSum[k] = (this.partSum[k] ?? 0) + v;
      if (v > (this.partMax[k] ?? 0)) this.partMax[k] = v;
    }
    // a slow frame: either our own work was heavy, or the wait since the last one was long
    if (costMs > 25 || dtMs > 60) {
      const parts: Row = {};
      for (const k in this.parts) if (this.parts[k] >= 0.05) parts[k] = r2(this.parts[k]);
      this.slow.push({ t: this.time(), dt: r1(dtMs), cost: r1(costMs), parts, ev: this.frameEv.length ? [...this.frameEv] : undefined, ...this.state() });
    }
    const now = performance.now();
    if (now - this.secT >= 1000) this.flush(now);
  }

  private flush(now: number) {
    const n = Math.max(1, this.frames);
    const parts: Row = {}, peaks: Row = {};
    for (const k in this.partSum) {
      const avg = this.partSum[k] / n;
      if (avg >= 0.02) parts[k] = r2(avg);
      if ((this.partMax[k] ?? 0) >= 4) peaks[k] = r1(this.partMax[k]);
    }
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const fps = r1(this.frames * 1000 / (now - this.secT));
    this.minFps.push(fps);
    this.minCost += this.costSum; this.minFrames += this.frames; this.minJank += this.j33;
    if (document.hidden) this.minHidden++;
    for (const k in this.partSum) this.minParts[k] = (this.minParts[k] ?? 0) + this.partSum[k];
    for (const k in this.counts) this.minCounts[k] = (this.minCounts[k] ?? 0) + this.counts[k];
    this.secs.push({
      t: this.time(),
      fps,
      dt: [r1(this.dtSum / n), r1(this.dtMax)],
      cost: [r2(this.costSum / n), r1(this.costMax)],
      jank: this.j33 || this.j50 ? [this.j33, this.j50] : undefined,
      parts,
      peaks: Object.keys(peaks).length ? peaks : undefined,
      counts: Object.keys(this.counts).length ? Object.fromEntries(Object.entries(this.counts).map(([k, v]) => [k, r1(v)])) : undefined,
      heapMB: mem ? Math.round(mem.usedJSHeapSize / 1048576) : undefined,
      ...this.state(),
    });
    this.secT = now;
    this.frames = 0; this.dtSum = 0; this.dtMax = 0; this.costSum = 0; this.costMax = 0; this.j33 = 0; this.j50 = 0;
    this.partSum = {}; this.partMax = {}; this.counts = {};
    if (now - this.minT >= 60000) this.minute(now);
  }

  /** the digest of the minute that just ended */
  private minute(now: number) {
    const n = Math.max(1, this.minFrames);
    const fps = [...this.minFps].sort((a, b) => a - b);
    const parts: Row = {};
    for (const [k, v] of Object.entries(this.minParts).sort((a, b) => b[1] - a[1])) if (v / n >= 0.02) parts[k] = r2(v / n);
    const gauges: Row = {};
    for (const [k, read] of Object.entries(this.gauges)) { try { gauges[k] = read(); } catch { /* gone */ } }
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
    let res: Row = {}, size: Row = {}, bench: Row | undefined;
    try { res = snapshot(true); } catch (e) { res = { err: String(e) }; }
    try { size = sizes(this.roots); } catch (e) { size = { err: String(e) } as Row; }
    try { if (!document.hidden) bench = microBench(); } catch { /* skipped */ }
    this.minutes.push({
      t: this.time(), min: Math.round(this.time() / 60),
      fps: fps.length ? [fps[fps.length >> 1], fps[Math.floor(fps.length * 0.05)], fps[0]] : undefined,
      cost: r2(this.minCost / n), frames: this.minFrames, jank: this.minJank || undefined, hidden: this.minHidden || undefined,
      parts,
      heapMB: mem ? [Math.round(mem.usedJSHeapSize / 1048576), Math.round(mem.totalJSHeapSize / 1048576)] : undefined,
      bench, ...res, gauges, sizes: size,
      loads: Object.keys(this.loadsMin).length ? this.loadsMin : undefined,
      counts: Object.keys(this.minCounts).length ? Object.fromEntries(Object.entries(this.minCounts).map(([k, v]) => [k, r1(v)])) : undefined,
      ...this.state(),
    });
    this.minT = now;
    this.minFps = []; this.minCost = 0; this.minFrames = 0; this.minJank = 0; this.minHidden = 0;
    this.minParts = {}; this.minCounts = {}; this.loadsMin = {};
  }

  /** how the numbers moved between the start (minutes 2 to 11) and the last 10 minutes */
  private trend(): Row | undefined {
    const m = this.minutes.list;
    if (m.length < 6) return undefined;
    const flat = (row: Row, pre = '', out: Record<string, number> = {}) => {
      for (const [k, v] of Object.entries(row)) {
        if (typeof v === 'number') out[pre + k] = v;
        else if (Array.isArray(v) && typeof v[0] === 'number') out[pre + k] = v[0];
        else if (v && typeof v === 'object' && !Array.isArray(v) && !['loads', 'calls', 'counts', 'canvasMakers'].includes(k)) flat(v as Row, pre + k + '.', out);
      }
      return out;
    };
    const avg = (rows: Row[]) => {
      const sum: Record<string, number> = {}, cnt: Record<string, number> = {};
      for (const r of rows) for (const [k, v] of Object.entries(flat(r))) { sum[k] = (sum[k] ?? 0) + v; cnt[k] = (cnt[k] ?? 0) + 1; }
      return Object.fromEntries(Object.keys(sum).map(k => [k, sum[k] / cnt[k]]));
    };
    const a = avg(m.slice(1, Math.min(11, m.length >> 1))), b = avg(m.slice(-10));
    const rows = Object.keys(b).filter(k => k in a && k !== 't' && k !== 'min' && !k.startsWith('canvas.made') && !k.startsWith('canvas.gone') && !k.startsWith('audio.made') && k !== 'raf')
      .map(k => ({ k, from: r2(a[k]), to: r2(b[k]), x: r2((Math.abs(b[k]) + 1) / (Math.abs(a[k]) + 1)) }))
      .filter(r => r.x >= 1.25 || r.x <= 0.8)
      .sort((p, q) => Math.max(q.x, 1 / q.x) - Math.max(p.x, 1 / p.x));
    return { minutes: [m[1]?.min, m[m.length - 1].min], moved: rows.slice(0, 60) };
  }

  /** what the device is (asked only when exporting) */
  private device(): Row {
    let gpu: string | undefined;
    try {
      const gl = document.createElement('canvas').getContext('webgl');
      if (gl) {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    } catch { /* no WebGL */ }
    const nav = navigator as Navigator & { deviceMemory?: number };
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
    return {
      app: 'Mizu', version: __APP_VERSION__, date: new Date().toISOString(), uptime: this.time(),
      platform: cap?.getPlatform?.() ?? 'web', ua: navigator.userAgent,
      screen: `${screen.width}x${screen.height}`, window: `${innerWidth}x${innerHeight}`, dpr: devicePixelRatio,
      cores: nav.hardwareConcurrency, memGB: nav.deviceMemory, gpu, lang: navigator.language,
    };
  }

  /** the whole journal as text (JSON, one entry per line so it stays readable) */
  text(): string {
    // a digest of the whole recording first: average cost of each part, worst seconds
    const secs = this.secs.list;
    const avg: Record<string, number> = {};
    for (const s of secs) for (const [k, v] of Object.entries(s.parts as Record<string, number>)) avg[k] = (avg[k] ?? 0) + v / secs.length;
    const fps = secs.map(s => s.fps as number).sort((a, b) => a - b);
    const digest = {
      seconds: secs.length, slowFrames: this.slow.length, events: this.events.length,
      fps: fps.length ? { median: fps[fps.length >> 1], low5: fps[Math.floor(fps.length * 0.05)] } : undefined,
      parts: Object.fromEntries(Object.entries(avg).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, r2(v)])),
      totals: Object.fromEntries(Object.entries(this.totals).map(([k, v]) => [k, r1(v)])),
      loads: this.loadsAll,
    };
    let now: Row = {};
    try { now = { ...snapshot(true), sizes: sizes(this.roots), bench: microBench() }; } catch (e) { now = { err: String(e) }; }
    const list = (rows: Row[]) => rows.length ? '[\n' + rows.map(r => '    ' + JSON.stringify(r)).join(',\n') + '\n  ]' : '[]';
    return '{\n'
      + '  "device": ' + JSON.stringify(this.device()) + ',\n'
      + '  "digest": ' + JSON.stringify(digest) + ',\n'
      + '  "trend": ' + JSON.stringify(this.trend() ?? null) + ',\n'
      + '  "now": ' + JSON.stringify(now) + ',\n'
      + '  "events": ' + list([...this.early, ...this.events.list]) + ',\n'
      + '  "minutes": ' + list(this.minutes.list) + ',\n'
      + '  "loads": ' + list(this.loads.list) + ',\n'
      + '  "slowFrames": ' + list(this.slow.list) + ',\n'
      + '  "seconds": ' + list(secs) + '\n'
      + '}\n';
  }

  /** catches what goes wrong outside the frame: long main-thread tasks, errors, the app pausing */
  watch() {
    installProbes();
    try {
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) if (e.duration >= 80) this.event('longtask', { ms: Math.round(e.duration) });
      }).observe({ type: 'longtask', buffered: true });
    } catch { /* not supported here */ }
    addEventListener('error', e => this.event('error', { msg: String(e.message).slice(0, 300), at: `${(e.filename || '').split('/').pop()}:${e.lineno}:${e.colno}` }));
    addEventListener('unhandledrejection', e => this.event('error', { msg: String((e.reason as Error)?.message ?? e.reason).slice(0, 300), async: true }));
    document.addEventListener('visibilitychange', () => this.event(document.hidden ? 'hidden' : 'visible'));
    addEventListener('pagehide', () => this.event('pagehide'));
    addEventListener('focus', () => this.event('focus'));
    addEventListener('blur', () => this.event('blur'));
    addEventListener('resize', () => this.event('resize', { window: `${innerWidth}x${innerHeight}` }));
  }
}

export const diag = new Diag();

const stamp = () => {
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};

export type Delivery = 'shared' | 'saved' | 'copied' | 'failed';

/**
 * The journal, handed to the player: on the phone the share sheet with the file (mail, Drive,
 * messages, save to files...), on the web a download. Falls back to copying the text.
 */
export async function exportDiag(): Promise<Delivery> {
  diag.event('export');
  const name = `mizu-journal-${stamp()}.json`, text = diag.text();
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) {
    try {
      const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
      const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
      await Share.share({ title: name, files: [uri], dialogTitle: name });
      return 'shared';
    } catch (e) {
      // the player closing the share sheet is not a failure
      if (/cancel/i.test(String((e as Error)?.message ?? e))) return 'shared';
    }
  } else {
    try {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return 'saved';
    } catch { /* fall back to the clipboard */ }
  }
  try { await navigator.clipboard.writeText(text); return 'copied'; } catch { return 'failed'; }
}
