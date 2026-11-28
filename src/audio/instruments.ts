import type { AudioEngine } from './engine';

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const idle = () => new Promise<void>(r => setTimeout(r, 0));

/**
 * Multi-sampled instrument: notes are synthesised offline (every 3 semitones)
 * then pitched with playbackRate. Cheap at runtime, rich in tone.
 */
export class Sampler {
  private samples = new Map<number, AudioBuffer>();
  ready = false;
  constructor(private eng: AudioEngine, private render: (f: number, sr: number) => Float32Array, private lo: number, private hi: number) {}

  async build() {
    const sr = this.eng.ctx.sampleRate;
    for (let m = this.lo; m <= this.hi; m += 3) {
      const data = this.render(mtof(m), sr);
      const b = this.eng.ctx.createBuffer(1, data.length, sr);
      b.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
      this.samples.set(m, b);
      await idle();
    }
    this.ready = true;
  }

  play(midi: number, when: number, vel: number, dest: AudioNode, dur = 4) {
    if (!this.ready) return;
    let best = this.lo, bd = 99;
    for (const k of this.samples.keys()) { const d = Math.abs(k - midi); if (d < bd) { bd = d; best = k; } }
    const c = this.eng.ctx;
    const src = c.createBufferSource();
    src.buffer = this.samples.get(best)!;
    src.playbackRate.value = Math.pow(2, (midi - best) / 12);
    const g = c.createGain();
    g.gain.setValueAtTime(vel, when);
    g.gain.setTargetAtTime(0, when + dur, 0.25);
    src.connect(g).connect(dest);
    src.start(when);
    src.stop(when + dur + 1.5);
  }
}

/** Warm felt piano: inharmonic partials, per-partial decay, soft hammer. */
export function renderPiano(f: number, sr: number): Float32Array {
  const len = Math.floor(sr * 3.2);
  const out = new Float32Array(len);
  const B = 0.00035;
  const parts = 9;
  for (let n = 1; n <= parts; n++) {
    const fn = f * n * Math.sqrt(1 + B * n * n);
    if (fn > sr * 0.45) break;
    const amp = (1 / Math.pow(n, 1.55)) * (n === 2 ? 0.75 : 1);
    const dec = 0.9 + n * 0.55 + f / 600;
    const w = (2 * Math.PI * fn) / sr;
    const det = 1 + (n % 2 ? 0.0007 : -0.0005); // gentle chorus between strings
    const w2 = w * det;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-t * dec) * 0.8 + Math.exp(-t * dec * 0.25) * 0.2;
      out[i] += amp * env * (Math.sin(w * i) + Math.sin(w2 * i) * 0.6);
    }
  }
  // felt hammer thump
  let lp = 0;
  for (let i = 0; i < sr * 0.03; i++) { lp += (Math.random() * 2 - 1 - lp) * 0.08; out[i] += lp * 0.4 * (1 - i / (sr * 0.03)); }
  const atk = Math.floor(sr * 0.004);
  let peak = 0;
  for (let i = 0; i < len; i++) { if (i < atk) out[i] *= i / atk; peak = Math.max(peak, Math.abs(out[i])); }
  for (let i = 0; i < len; i++) out[i] = (out[i] / peak) * 0.6;
  return out;
}

/** Koto: Karplus–Strong plucked string with a bright attack and body resonance. */
export function renderKoto(f: number, sr: number): Float32Array {
  const len = Math.floor(sr * 2.6);
  const out = new Float32Array(len);
  const N = Math.max(2, Math.round(sr / f));
  const buf = new Float32Array(N);
  // pluck excitation: noise shaped near the bridge (bright)
  for (let i = 0; i < N; i++) buf[i] = (Math.random() * 2 - 1) * (1 - Math.abs(i / N - 0.18));
  let idx = 0, prev = 0;
  const damp = 0.996 - f / 90000;
  for (let i = 0; i < len; i++) {
    const cur = buf[idx];
    const nxt = buf[(idx + 1) % N];
    const v = damp * (0.5 * (cur + nxt) * 0.7 + 0.3 * prev);
    prev = cur;
    buf[idx] = v;
    out[i] = cur;
    idx = (idx + 1) % N;
  }
  // wooden body: a resonant one-pole bump
  let y1 = 0;
  let peak = 0;
  for (let i = 0; i < len; i++) { y1 = y1 * 0.6 + out[i] * 0.4; out[i] = out[i] * 0.7 + y1 * 0.5; peak = Math.max(peak, Math.abs(out[i])); }
  for (let i = 0; i < len; i++) out[i] = (out[i] / peak) * 0.55 * Math.min(1, (len - i) / (sr * 0.3));
  return out;
}

/** Soft mallet / bell (used for UI and sparkles). */
export function renderBell(f: number, sr: number): Float32Array {
  const len = Math.floor(sr * 2.4);
  const out = new Float32Array(len);
  const ratios = [1, 2.76, 5.4, 8.93];
  const amps = [1, 0.45, 0.2, 0.08];
  for (let k = 0; k < ratios.length; k++) {
    const w = (2 * Math.PI * f * ratios[k]) / sr;
    const dec = 1.6 + k * 2.2;
    for (let i = 0; i < len; i++) out[i] += amps[k] * Math.exp(-(i / sr) * dec) * Math.sin(w * i);
  }
  for (let i = 0; i < 80; i++) out[i] *= i / 80;
  return out.map(v => v * 0.4);
}

/** Shakuhachi-like breathy flute, synthesised live. */
export function flute(eng: AudioEngine, midi: number, when: number, dur: number, vel: number, dest: AudioNode) {
  const c = eng.ctx;
  const f = mtof(midi);
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(f * 0.94, when);          // meri: slide up into the note
  o.frequency.exponentialRampToValueAtTime(f, when + 0.18);
  const o2 = c.createOscillator();
  o2.type = 'triangle';
  o2.frequency.value = f * 2;
  const vib = c.createOscillator();
  vib.frequency.value = 4.6;
  const vibG = c.createGain();
  vibG.gain.setValueAtTime(0, when);
  vibG.gain.linearRampToValueAtTime(f * 0.012, when + dur * 0.6);
  vib.connect(vibG).connect(o.frequency);
  const breath = c.createBufferSource();
  breath.buffer = eng.noise();
  breath.loop = true;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass'; bp.frequency.value = f * 2; bp.Q.value = 3;
  const bg = c.createGain();
  bg.gain.value = 0.09;
  const g = c.createGain();
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(vel, when + 0.14);
  g.gain.setTargetAtTime(vel * 0.75, when + 0.2, 0.4);
  g.gain.setTargetAtTime(0, when + dur, 0.18);
  const o2g = c.createGain();
  o2g.gain.value = 0.08;
  o.connect(g); o2.connect(o2g).connect(g);
  breath.connect(bp).connect(bg).connect(g);
  g.connect(dest);
  const end = when + dur + 1;
  for (const s of [o, o2, vib, breath]) { s.start(when); s.stop(end); }
}

/** Warm analogue-style pad voice. Returns a stop function. */
export function pad(eng: AudioEngine, midis: number[], when: number, dur: number, vel: number, dest: AudioNode, bright = 700) {
  const c = eng.ctx;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = bright; lp.Q.value = 0.4;
  const g = c.createGain();
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(vel, when + dur * 0.35);
  g.gain.setValueAtTime(vel, when + dur * 0.65);
  g.gain.linearRampToValueAtTime(0, when + dur + 1.2);
  lp.connect(g).connect(dest);
  for (const m of midis) {
    for (const det of [-7, 6]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = mtof(m);
      o.detune.value = det;
      const og = c.createGain();
      og.gain.value = 0.11 / midis.length;
      o.connect(og).connect(lp);
      o.start(when); o.stop(when + dur + 1.4);
    }
  }
}

export { mtof };
