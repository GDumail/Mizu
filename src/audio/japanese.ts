import type { AudioEngine } from './engine';
import { mtof } from './instruments';

/**
 * Japanese-flavoured instruments, all synthesised:
 * shakuhachi (breathy bamboo flute), bowed low strings (cello / kokyū-like), shō (mouth organ
 * clusters), rin (singing bowl) and soft percussion (taiko, tsuzumi, hyōshigi).
 */

/** Shakuhachi: soft sine core, airy breath, slide into the note (meri), slow late vibrato, breathy release. */
export function shakuhachi(eng: AudioEngine, midi: number, when: number, dur: number, vel: number, dest: AudioNode) {
  const c = eng.ctx;
  const f = mtof(midi);
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(f * 0.93, when);
  o.frequency.exponentialRampToValueAtTime(f, when + 0.22);
  // tiny upward bend at the end of long notes (kari)
  if (dur > 1.2) { o.frequency.setValueAtTime(f, when + dur * 0.8); o.frequency.exponentialRampToValueAtTime(f * 1.012, when + dur); }
  const h2 = c.createOscillator();
  h2.type = 'triangle';
  h2.frequency.value = f * 2;
  const vib = c.createOscillator();
  vib.frequency.value = 4.2;
  const vibG = c.createGain();
  vibG.gain.setValueAtTime(0, when);
  vibG.gain.linearRampToValueAtTime(0, when + dur * 0.35);
  vibG.gain.linearRampToValueAtTime(f * 0.011, when + dur * 0.85);
  vib.connect(vibG).connect(o.frequency);
  // breath: band-passed noise that swells at the attack (muraiki) then stays faint
  const br = c.createBufferSource();
  br.buffer = eng.noise(); br.loop = true;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f * 2.2; bp.Q.value = 1.6;
  const bg = c.createGain();
  bg.gain.setValueAtTime(0, when);
  bg.gain.linearRampToValueAtTime(0.32, when + 0.08);
  bg.gain.setTargetAtTime(0.08, when + 0.12, 0.25);
  const g = c.createGain();
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(vel, when + 0.18);
  g.gain.setTargetAtTime(vel * 0.8, when + 0.25, 0.6);
  g.gain.setTargetAtTime(0, when + dur, 0.22);
  const h2g = c.createGain(); h2g.gain.value = 0.06;
  o.connect(g); h2.connect(h2g).connect(g);
  br.connect(bp).connect(bg).connect(g);
  g.connect(dest);
  const end = when + dur + 1.2;
  for (const s of [o, h2, vib, br]) { s.start(when); s.stop(end); }
}

/** Bowed low string (cello-like): band-limited saw through a wooden body, slow bow attack, gentle vibrato. */
export function cello(eng: AudioEngine, midi: number, when: number, dur: number, vel: number, dest: AudioNode) {
  const c = eng.ctx;
  const f = mtof(midi);
  const g = c.createGain();
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(vel, when + Math.min(0.9, dur * 0.35));
  g.gain.setValueAtTime(vel, when + dur * 0.7);
  g.gain.linearRampToValueAtTime(0, when + dur + 0.8);
  // wooden body: a low-pass plus two soft formants
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100; lp.Q.value = 0.5;
  const f1 = c.createBiquadFilter(); f1.type = 'peaking'; f1.frequency.value = 260; f1.Q.value = 1.2; f1.gain.value = 5;
  const f2 = c.createBiquadFilter(); f2.type = 'peaking'; f2.frequency.value = 720; f2.Q.value = 1.5; f2.gain.value = 3;
  lp.connect(f1).connect(f2).connect(g).connect(dest);
  const vib = c.createOscillator(); vib.frequency.value = 4.8;
  const vibG = c.createGain();
  vibG.gain.setValueAtTime(0, when);
  vibG.gain.linearRampToValueAtTime(f * 0.006, when + dur * 0.5);
  vib.connect(vibG);
  for (const det of [-5, 4]) {
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    o.detune.value = det;
    vibG.connect(o.frequency);
    const og = c.createGain(); og.gain.value = 0.22;
    o.connect(og).connect(lp);
    o.start(when); o.stop(when + dur + 1);
  }
  // faint bow hair noise
  const n = c.createBufferSource(); n.buffer = eng.noise(); n.loop = true;
  const nb = c.createBiquadFilter(); nb.type = 'bandpass'; nb.frequency.value = 1800; nb.Q.value = 0.8;
  const ng = c.createGain(); ng.gain.value = 0.012;
  n.connect(nb).connect(ng).connect(g);
  n.start(when, Math.random() * 2); n.stop(when + dur + 1);
  vib.start(when); vib.stop(when + dur + 1);
}

/** Shō: airy cluster chord (aitake) of soft reed partials that breathes in and out. */
export function sho(eng: AudioEngine, midis: number[], when: number, dur: number, vel: number, dest: AudioNode) {
  const c = eng.ctx;
  const g = c.createGain();
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(vel, when + dur * 0.4);
  g.gain.linearRampToValueAtTime(vel * 0.8, when + dur * 0.7);
  g.gain.linearRampToValueAtTime(0, when + dur + 1.5);
  const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 300;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200;
  hp.connect(lp).connect(g).connect(dest);
  for (const m of midis) {
    const f = mtof(m);
    for (const [mul, a, type] of [[1, 1, 'triangle'], [2, 0.25, 'sine'], [3, 0.12, 'sine']] as [number, number, OscillatorType][]) {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = f * mul;
      o.detune.value = (Math.random() - 0.5) * 8;
      const og = c.createGain(); og.gain.value = (0.09 * a) / midis.length;
      o.connect(og).connect(hp);
      o.start(when); o.stop(when + dur + 1.6);
    }
  }
}

/** Rin (singing bowl): slowly beating inharmonic partials with a very long decay. */
export function renderRin(f: number, sr: number): Float32Array {
  const len = Math.floor(sr * 7);
  const out = new Float32Array(len);
  const parts: [number, number, number][] = [[1, 1, 0.42], [2.74, 0.5, 0.7], [5.22, 0.22, 1.1], [8.5, 0.08, 1.8]];
  for (const [ratio, amp, dec] of parts) {
    const w1 = (2 * Math.PI * f * ratio) / sr, w2 = w1 * 1.0035; // close pair → slow beating
    for (let i = 0; i < len; i++) {
      const e = Math.exp(-(i / sr) * dec);
      out[i] += amp * e * (Math.sin(w1 * i) + 0.7 * Math.sin(w2 * i));
    }
  }
  for (let i = 0; i < 120; i++) out[i] *= i / 120;
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(out[i]));
  for (let i = 0; i < len; i++) out[i] = (out[i] / peak) * 0.5;
  return out;
}

/** Taiko: deep, soft membrane hit. */
export function taiko(eng: AudioEngine, when: number, vel: number, dest: AudioNode) {
  const c = eng.ctx;
  const o = c.createOscillator();
  o.frequency.setValueAtTime(92, when);
  o.frequency.exponentialRampToValueAtTime(48, when + 0.35);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(vel, when + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 1.1);
  o.connect(g).connect(dest);
  // body tone in the mid range so the drum is still heard on phone speakers
  const o2 = c.createOscillator();
  o2.frequency.setValueAtTime(190, when);
  o2.frequency.exponentialRampToValueAtTime(140, when + 0.25);
  const g2 = c.createGain();
  g2.gain.setValueAtTime(0.0001, when);
  g2.gain.exponentialRampToValueAtTime(vel * 0.5, when + 0.01);
  g2.gain.exponentialRampToValueAtTime(0.0001, when + 0.5);
  o2.connect(g2).connect(dest);
  o2.start(when); o2.stop(when + 0.55);
  // skin slap
  const n = c.createBufferSource(); n.buffer = eng.noise();
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
  const ng = c.createGain();
  ng.gain.setValueAtTime(vel * 0.4, when); ng.gain.exponentialRampToValueAtTime(0.0001, when + 0.12);
  n.connect(lp).connect(ng).connect(dest);
  o.start(when); o.stop(when + 1.2);
  n.start(when, Math.random() * 2); n.stop(when + 0.15);
}

/** Kotsuzumi: the characteristic hollow "pon" with a pitch that falls then lifts. */
export function tsuzumi(eng: AudioEngine, when: number, vel: number, dest: AudioNode, high = false) {
  const c = eng.ctx;
  const f = high ? 330 : 230;
  const o = c.createOscillator();
  o.frequency.setValueAtTime(f * 1.25, when);
  o.frequency.exponentialRampToValueAtTime(f * 0.92, when + 0.08);
  o.frequency.exponentialRampToValueAtTime(f, when + 0.3);
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f * 1.5; bp.Q.value = 1.2;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(vel, when + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.45);
  o.connect(g); o.connect(bp).connect(g);
  g.connect(dest);
  o.start(when); o.stop(when + 0.5);
}

/** Hyōshigi: two wooden clappers, a short dry knock. */
export function hyoshigi(eng: AudioEngine, when: number, vel: number, dest: AudioNode) {
  const c = eng.ctx;
  const o = c.createOscillator();
  o.frequency.value = 1350 + Math.random() * 60;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(vel, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.09);
  const n = c.createBufferSource(); n.buffer = eng.noise();
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 2;
  const ng = c.createGain();
  ng.gain.setValueAtTime(vel * 0.6, when); ng.gain.exponentialRampToValueAtTime(0.0001, when + 0.04);
  o.connect(g).connect(dest);
  n.connect(bp).connect(ng).connect(dest);
  o.start(when); o.stop(when + 0.1);
  n.start(when, Math.random() * 2); n.stop(when + 0.05);
}
