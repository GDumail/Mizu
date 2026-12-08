/**
 * Watches what the page holds in the browser over hours of play, to find what builds up:
 * canvases (how many are alive, how much pixel memory, and which line of code made them), audio
 * nodes, timers, event listeners, frame callbacks, running animations, DOM nodes, worker messages,
 * and the costly canvas calls (pixel reads and writes, gradients, patterns).
 *
 * Everything is counted by small wrappers installed once at launch; nothing is stored per call
 * except a short "where from" key for each new canvas and audio node. `snapshot()` reads the
 * gauges and resets the per-period counters.
 */
type Row = Record<string, unknown>;
type Site = { made: number; alive: number; px: number };

const pending: Record<string, number> = {}; // per-period counters
const bump = (k: string, n = 1) => { pending[k] = (pending[k] ?? 0) + n; };

/** the two callers outside the probe, shortened to "function file:line:col" */
function where(skip = 3): string {
  const lines = (new Error().stack ?? '').split('\n').map(l => l.trim()).filter(l => l && l !== 'Error');
  return lines.slice(skip - 1, skip + 1)
    .map(l => l.replace(/^at /, '').replace(/https?:\/\/[^)\s]*\//, '').replace(/\?t=\d+/, '').replace(/[()]/g, ''))
    .join(' < ') || '?';
}

// ---- canvases ----
const cvInfo = new WeakMap<HTMLCanvasElement, { px: number; site: Site; key: string }>();
const sites = new Map<string, Site>();
let cvMade = 0, cvGone = 0, cvAlive = 0, cvPx = 0;
const cvGc = new FinalizationRegistry<{ px: number; site: Site }>(h => {
  cvGone++; cvAlive--; cvPx -= h.px; h.site.alive--; h.site.px -= h.px;
});
function trackCanvas(cv: HTMLCanvasElement, key: string) {
  let site = sites.get(key);
  if (!site) { site = { made: 0, alive: 0, px: 0 }; sites.set(key, site); }
  site.made++; site.alive++; cvMade++; cvAlive++;
  const info = { px: 0, site, key };
  cvInfo.set(cv, info);
  cvGc.register(cv, info);
  return info;
}

// ---- audio ----
const audioMade: Record<string, number> = {};
const audioAlive: Record<string, number> = {};
const audioGc = new FinalizationRegistry<string>(k => { audioAlive[k]--; });
const contexts = new Set<BaseAudioContext>();

// ---- timers, listeners, frames ----
const intervals = new Set<number>();
let listenersNet = 0;
const listenerKinds = new Map<string, number>();
let rafCalls = 0;
let workerOut = 0, workerIn = 0;

let installed = false;

export function installProbes() {
  if (installed) return;
  installed = true;
  try {
    const make = Document.prototype.createElement;
    Document.prototype.createElement = function (this: Document, tag: string, opts?: ElementCreationOptions) {
      const e = make.call(this, tag, opts);
      if (tag.toLowerCase() === 'canvas') trackCanvas(e as HTMLCanvasElement, where(3));
      return e;
    } as typeof make;
    for (const dim of ['width', 'height'] as const) {
      const d = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, dim)!;
      Object.defineProperty(HTMLCanvasElement.prototype, dim, {
        ...d,
        set(this: HTMLCanvasElement, v: number) {
          d.set!.call(this, v);
          const info = cvInfo.get(this) ?? trackCanvas(this, 'page');
          const delta = this.width * this.height - info.px;
          info.px += delta; info.site.px += delta; cvPx += delta;
          bump('cvResize');
        },
      });
    }
    const C2 = CanvasRenderingContext2D.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const m of ['getImageData', 'putImageData', 'createImageData', 'createPattern', 'createLinearGradient', 'createRadialGradient', 'createConicGradient']) {
      const f = C2[m];
      if (typeof f !== 'function') continue;
      C2[m] = function (this: unknown, ...a: unknown[]) { bump(m); return f.apply(this, a); };
    }
    const getCtx = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: unknown[]) {
      bump('getContext');
      return (getCtx as (...x: unknown[]) => unknown).apply(this, a);
    } as typeof getCtx;
  } catch { /* canvases unwatched */ }

  try {
    const AC = (window as unknown as { BaseAudioContext?: { prototype: Record<string, unknown> } }).BaseAudioContext;
    if (AC) for (const m of Object.getOwnPropertyNames(AC.prototype)) {
      if (!m.startsWith('create')) continue;
      const f = Object.getOwnPropertyDescriptor(AC.prototype, m)?.value;
      if (typeof f !== 'function') continue;
      const k = m.slice(6);
      AC.prototype[m] = function (this: BaseAudioContext, ...a: unknown[]) {
        const n = f.apply(this, a);
        contexts.add(this);
        audioMade[k] = (audioMade[k] ?? 0) + 1;
        audioAlive[k] = (audioAlive[k] ?? 0) + 1;
        if (n && typeof n === 'object') audioGc.register(n, k);
        return n;
      };
    }
  } catch { /* audio unwatched */ }

  const sI = window.setInterval, cI = window.clearInterval, sT = window.setTimeout;
  window.setInterval = ((...a: Parameters<typeof sI>) => { const id = sI(...a); intervals.add(id); bump('setInterval'); return id; }) as typeof sI;
  window.clearInterval = ((id?: number) => { if (id !== undefined) intervals.delete(id); cI(id); }) as typeof cI;
  window.setTimeout = ((...a: Parameters<typeof sT>) => { bump('setTimeout'); return sT(...a); }) as typeof sT;
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = (cb: FrameRequestCallback) => { rafCalls++; return raf.call(window, cb); };

  const add = EventTarget.prototype.addEventListener, rem = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (this: EventTarget | undefined, type: string, ...rest: unknown[]) {
    listenersNet++;
    const k = ((this ?? window)?.constructor?.name ?? '?') + ':' + type;
    listenerKinds.set(k, (listenerKinds.get(k) ?? 0) + 1);
    return (add as (...x: unknown[]) => void).call(this, type, ...rest);
  } as typeof add;
  EventTarget.prototype.removeEventListener = function (this: EventTarget | undefined, type: string, ...rest: unknown[]) {
    listenersNet--;
    const k = ((this ?? window)?.constructor?.name ?? '?') + ':' + type;
    listenerKinds.set(k, (listenerKinds.get(k) ?? 0) - 1);
    return (rem as (...x: unknown[]) => void).call(this, type, ...rest);
  } as typeof rem;

  try {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...a: unknown[]) { workerOut++; return (post as (...x: unknown[]) => void).apply(this, a); } as typeof post;
  } catch { /* no workers */ }
}

/** a worker reply arrived (counted by the code that owns the worker) */
export function workerReply() { workerIn++; }

const top = <T>(entries: [string, T][], by: (v: T) => number, n: number) =>
  entries.sort((a, b) => by(b[1]) - by(a[1])).slice(0, n);

/** the gauges now, plus what happened since the previous snapshot */
export function snapshot(full: boolean): Row {
  const calls = { ...pending };
  for (const k in pending) delete pending[k];
  const out: Row = {
    canvas: { alive: cvAlive, MB: Math.round(cvPx * 4 / 1048576 * 10) / 10, made: cvMade, gone: cvGone },
    calls: Object.keys(calls).length ? calls : undefined,
    audio: { alive: Object.values(audioAlive).reduce((a, b) => a + b, 0), made: Object.values(audioMade).reduce((a, b) => a + b, 0), ctx: [...contexts].map(c => c.state + '@' + Math.round(c.currentTime)) },
    timers: { intervals: intervals.size },
    listeners: listenersNet,
    raf: rafCalls,
    worker: [workerOut, workerIn],
  };
  if (full) {
    out.canvasSites = Object.fromEntries(top([...sites.entries()], s => s.px + s.alive * 1e4, 14)
      .map(([k, s]) => [k, [s.alive, Math.round(s.px * 4 / 1048576 * 10) / 10, s.made]]));
    out.canvasMakers = Object.fromEntries(top([...sites.entries()], s => s.made, 10).map(([k, s]) => [k, s.made]));
    out.audioAlive = { ...audioAlive };
    out.listenerKinds = Object.fromEntries(top([...listenerKinds.entries()], v => v, 16));
    try {
      out.dom = document.getElementsByTagName('*').length;
      out.animations = document.getAnimations?.().length;
    } catch { /* old browser */ }
  }
  return out;
}

/**
 * Sizes of every array, map and set reachable from the given objects (a few levels deep): what
 * keeps growing shows up when two snapshots far apart are compared.
 */
export function sizes(roots: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  const seen = new WeakSet<object>();
  let budget = 6000;
  const note = (path: string, n: number) => { if (n >= 16 && n > (out[path] ?? 0)) out[path] = n; };
  const walk = (v: unknown, path: string, depth: number) => {
    if (!v || typeof v !== 'object' || budget-- <= 0) return;
    if (seen.has(v)) return;
    seen.add(v);
    if (v instanceof Node || ArrayBuffer.isView(v) || v instanceof ArrayBuffer || v instanceof ImageData
      || (typeof AudioNode !== 'undefined' && v instanceof AudioNode) || v instanceof CanvasRenderingContext2D) return;
    if (Array.isArray(v)) {
      note(path, v.length);
      if (depth > 0) for (let i = 0; i < Math.min(3, v.length); i++) walk(v[i], path + '[]', depth - 1);
      return;
    }
    if (v instanceof Map || v instanceof Set) {
      note(path, v.size);
      if (depth > 0) { let i = 0; for (const x of v.values()) { if (i++ >= 3) break; walk(x, path + '{}', depth - 1); } }
      return;
    }
    if (depth <= 0) return;
    for (const k of Object.keys(v)) {
      let x: unknown;
      try { x = (v as Record<string, unknown>)[k]; } catch { continue; }
      if (x && typeof x === 'object') walk(x, path + '.' + k, depth - 1);
    }
  };
  for (const [name, r] of Object.entries(roots)) walk(r, name, 5);
  return out;
}

/** a fixed little workload, timed: if it gets slower over the hours, the device or browser did */
export function microBench(): { js: number; draw: number } {
  let t = performance.now();
  let s = 0;
  for (let i = 0; i < 200000; i++) s += Math.sin(i * 0.001) * Math.sqrt(i);
  const js = performance.now() - t;
  const cv = benchCv ??= document.createElement('canvas');
  if (cv.width !== 256) { cv.width = 256; cv.height = 256; }
  const c = cv.getContext('2d')!;
  t = performance.now();
  for (let i = 0; i < 300; i++) {
    c.fillStyle = `rgb(${i % 255},${(i * 7) % 255},${s > 0 ? 90 : 91})`;
    c.beginPath(); c.arc((i * 37) % 256, (i * 91) % 256, 6 + (i % 9), 0, 6.283); c.fill();
  }
  c.getImageData(0, 0, 1, 1); // waits for the drawing to be done
  const draw = performance.now() - t;
  return { js: Math.round(js * 100) / 100, draw: Math.round(draw * 100) / 100 };
}
let benchCv: HTMLCanvasElement | undefined;
