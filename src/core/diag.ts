/**
 * Diagnostic journal: a light recorder, always on, of how the game runs on this device, so a
 * problem seen on a phone can be studied afterwards. The player exports it from the settings as a
 * file and sends it.
 *
 * - every second: frame rate, frame intervals and janks, the cost of each part of the frame
 *   (averaged), work done between frames (floor chunks arriving), and a snapshot of the game state;
 * - every slow frame in detail: the cost of each part of that very frame and what happened in it;
 * - notable events: captures, abilities, held time, teleports, biomes, quality steps, long tasks,
 *   errors, the app going to the background...
 *
 * Only the last ~15 minutes are kept. Nothing personal is recorded (no save content, no position
 * history beyond the per-second snapshot).
 */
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
  private events = new Ring<Row>(800);
  private slow = new Ring<Row>(300);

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
    this.events.push({ t: this.time(), k: kind, ...data });
    this.frameEv.push(kind);
  }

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
    this.secs.push({
      t: this.time(),
      fps: r1(this.frames * 1000 / (now - this.secT)),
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
    };
    const list = (rows: Row[]) => rows.length ? '[\n' + rows.map(r => '    ' + JSON.stringify(r)).join(',\n') + '\n  ]' : '[]';
    return '{\n'
      + '  "device": ' + JSON.stringify(this.device()) + ',\n'
      + '  "digest": ' + JSON.stringify(digest) + ',\n'
      + '  "events": ' + list(this.events.list) + ',\n'
      + '  "slowFrames": ' + list(this.slow.list) + ',\n'
      + '  "seconds": ' + list(secs) + '\n'
      + '}\n';
  }

  /** catches what goes wrong outside the frame: long main-thread tasks, errors, the app pausing */
  watch() {
    try {
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) if (e.duration >= 80) this.event('longtask', { ms: Math.round(e.duration) });
      }).observe({ type: 'longtask', buffered: true });
    } catch { /* not supported here */ }
    addEventListener('error', e => this.event('error', { msg: String(e.message).slice(0, 300), at: `${(e.filename || '').split('/').pop()}:${e.lineno}:${e.colno}` }));
    addEventListener('unhandledrejection', e => this.event('error', { msg: String((e.reason as Error)?.message ?? e.reason).slice(0, 300), async: true }));
    document.addEventListener('visibilitychange', () => this.event(document.hidden ? 'hidden' : 'visible'));
    addEventListener('resize', () => this.event('resize', { window: `${innerWidth}x${innerHeight}` }));
  }
}

export const diag = new Diag();

const stamp = () => {
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};
const isNative = () => !!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

export type Delivery = 'downloaded' | 'documents' | 'shared' | 'saved' | 'copied' | 'failed';

/**
 * Hands a text file to the player.
 * - `toDownloads`: on the phone, written straight into the Download folder (then Documents if
 *   that is refused, then the share sheet);
 * - otherwise, on the phone, the share sheet with the file (mail, Drive, messages, save to files...).
 * On the web it is a download. Falls back to copying the text.
 */
export async function deliverFile(name: string, text: string, toDownloads = false): Promise<Delivery> {
  if (isNative()) {
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
    if (toDownloads) {
      try {
        await Filesystem.writeFile({ path: 'Download/' + name, data: text, directory: Directory.ExternalStorage, encoding: Encoding.UTF8, recursive: true });
        return 'downloaded';
      } catch (e) { diag.event('error', { msg: 'download: ' + String((e as Error)?.message ?? e).slice(0, 200) }); }
      try {
        await Filesystem.writeFile({ path: name, data: text, directory: Directory.Documents, encoding: Encoding.UTF8, recursive: true });
        return 'documents';
      } catch (e) { diag.event('error', { msg: 'documents: ' + String((e as Error)?.message ?? e).slice(0, 200) }); }
    }
    try {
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

/** The journal, handed to the player (share sheet on the phone, download on the web). */
export function exportDiag(): Promise<Delivery> {
  return deliverFile(`mizu-journal-${stamp()}.json`, diag.text());
}

/** A benchmark result, written straight into the downloads. */
export function exportBench(text: string): Promise<Delivery> {
  return deliverFile(`mizu-benchmark-${stamp()}.json`, text, true);
}
