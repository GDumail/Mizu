import type { AudioEngine } from './engine';
import { flute, pad, renderKoto, renderPiano, Sampler } from './instruments';

export interface Mood { night: number; rain: number; storm: number; season: number /* 0..3 */; mythic?: number /* 0..1 proximity */ }

// Chord progressions as scale-degree triads/7ths (0-based degrees of a major scale)
const PROGS: number[][] = [
  [3, 2, 5, 0],     // IVmaj7 – iii7 – vi7 – Imaj7 (lo-fi classic)
  [0, 5, 3, 4],     // I – vi – IV – V
  [1, 4, 0, 0],     // ii – V – I – I
  [5, 3, 0, 4],     // vi – IV – I – V
  [0, 3, 0, 4],
  [3, 4, 2, 5],
];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const YO = [0, 2, 4, 7, 9]; // pentatonic melody scale (yo)
const KEYS = [62, 64, 57, 60]; // spring D, summer E, autumn A, winter C

/** Generative, never-repeating, chill score: pads, felt piano, koto, shakuhachi, soft lo-fi beat. */
export class Music {
  private piano: Sampler;
  private koto: Sampler;
  private bus: GainNode;
  private dry: GainNode;
  private wet: GainNode;
  private drumBus: GainNode;
  private crackleGain: GainNode;
  private timer = 0;
  private nextBar = 0;
  private bar = 0;
  private bpm = 68;
  private section = { prog: PROGS[0], drums: false, lead: 0, density: 0.6, motif: [] as [number, number, number][] };
  mood: Mood = { night: 0, rain: 0, storm: 0, season: 0 };
  private key = 62;
  private targetKey = 62;
  running = false;

  constructor(private eng: AudioEngine) {
    const c = eng.ctx;
    this.piano = new Sampler(eng, renderPiano, 45, 90);
    this.koto = new Sampler(eng, renderKoto, 52, 88);
    this.bus = c.createGain();
    // gentle tape-like tone: lowpass at the end of the music chain
    const tone = c.createBiquadFilter();
    tone.type = 'lowpass'; tone.frequency.value = 5200;
    this.bus.connect(tone).connect(eng.music);
    this.dry = c.createGain(); this.dry.gain.value = 0.85; this.dry.connect(this.bus);
    this.wet = c.createGain(); this.wet.gain.value = 0.55; this.wet.connect(eng.reverbSend);
    const mix = c.createGain(); mix.connect(this.dry); mix.connect(this.wet);
    this.input = mix;
    this.drumBus = c.createGain(); this.drumBus.gain.value = 0; this.drumBus.connect(this.bus);
    this.crackleGain = c.createGain(); this.crackleGain.gain.value = 0; this.crackleGain.connect(this.bus);
  }
  private input: GainNode;

  async load() {
    await this.piano.build();
    await this.koto.build();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.nextBar = this.eng.now + 0.4;
    this.newSection();
    this.startCrackle();
    this.timer = window.setInterval(() => this.schedule(), 120);
  }

  stop() { this.running = false; clearInterval(this.timer); }

  private startCrackle() {
    const c = this.eng.ctx, len = c.sampleRate * 3;
    const b = c.createBuffer(1, len, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() < 0.0009 ? (Math.random() * 2 - 1) * 0.8 : (Math.random() * 2 - 1) * 0.012;
    const s = c.createBufferSource();
    s.buffer = b; s.loop = true;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1200;
    s.connect(hp).connect(this.crackleGain);
    s.start();
  }

  private beat() { return 60 / this.bpm; }

  private newSection() {
    const m = this.mood;
    const r = Math.random;
    let prog = PROGS[Math.floor(r() * PROGS.length)];
    if (m.storm > 0.5 || (m.night > 0.6 && r() < 0.5)) prog = [5, 3, 5, 4]; // darker, relative-minor centred
    const drums = m.night < 0.5 && m.storm < 0.5 && r() < 0.55;
    const lead = Math.floor(r() * 3); // 0 piano, 1 koto, 2 shakuhachi
    this.section = { prog, drums, lead, density: 0.35 + r() * 0.4 - m.night * 0.15, motif: this.makeMotif() };
    this.targetKey = KEYS[Math.round(m.season) % 4];
    const t = this.eng.now;
    this.drumBus.gain.setTargetAtTime(drums ? 0.55 : 0, t, 2);
    this.crackleGain.gain.setTargetAtTime(drums ? 0.5 : 0.15, t, 2);
  }

  /** A 2-bar rhythmic/melodic cell: [beatOffset, scaleStep, lengthBeats] */
  private makeMotif(): [number, number, number][] {
    const out: [number, number, number][] = [];
    let step = Math.floor(Math.random() * 5);
    let b = Math.random() < 0.5 ? 0 : 0.5;
    while (b < 7) {
      const len = [0.5, 1, 1, 1.5, 2][Math.floor(Math.random() * 5)];
      if (Math.random() < 0.72) out.push([b, step, len]);
      step += [-2, -1, -1, 1, 1, 2, 0][Math.floor(Math.random() * 7)];
      step = Math.max(-2, Math.min(8, step));
      b += len + (Math.random() < 0.3 ? 0.5 : 0);
    }
    return out;
  }

  private chordNotes(deg: number, base: number): number[] {
    const n = (d: number) => base + MAJOR[((d % 7) + 7) % 7] + Math.floor(d / 7) * 12;
    return [n(deg), n(deg + 2), n(deg + 4), n(deg + 6)];
  }

  /** Pentatonic note `step` above the current key (public for SFX that stay in key). */
  note(step: number): number { return this.yoNote(step, this.key); }

  private yoNote(step: number, base: number): number {
    const o = Math.floor(step / 5), i = ((step % 5) + 5) % 5;
    return base + 12 + YO[i] + o * 12;
  }

  private schedule() {
    if (!this.running) return;
    const ahead = this.eng.now + 0.6;
    while (this.nextBar < ahead) {
      this.playBar(this.nextBar);
      this.nextBar += this.beat() * 4;
      this.bar++;
      if (this.bar % 8 === 0) this.newSection();
    }
  }

  private playBar(t: number) {
    // slow key drift to follow seasons (only on section starts to stay musical)
    if (this.bar % 8 === 0 && this.key !== this.targetKey) this.key = this.targetKey;
    const B = this.beat();
    const m = this.mood;
    const s = this.section;
    const deg = s.prog[Math.floor(this.bar / 2) % s.prog.length];
    const root = this.key - 12;
    const chord = this.chordNotes(deg, root);
    const out = this.input;

    // pad every 2 bars
    if (this.bar % 2 === 0) pad(this.eng, chord.map(n => n + 12), t, B * 8, 0.32 + m.night * 0.12, out, 600 + (1 - m.night) * 500);

    // felt piano: broken chord, sparse & humanised
    const pianoVel = 0.22 + m.rain * 0.08;
    const pattern = Math.random() < 0.5 ? [0, 1.5, 3] : [0, 1, 2.5, 3.5];
    for (const [i, pb] of pattern.entries()) {
      if (Math.random() > 0.55 + s.density * 0.4) continue;
      const note = chord[i % chord.length] + 12;
      this.piano.play(note, t + pb * B + (Math.random() - 0.5) * 0.02, pianoVel * (0.7 + Math.random() * 0.3), out, B * 3);
    }
    // bass
    if (s.drums || this.bar % 2 === 0) this.piano.play(chord[0] - 12 + (chord[0] - 12 < 40 ? 12 : 0), t, 0.24, out, B * 4);

    // lead melody: motif on even bars, variation on odd bars, rests sometimes
    const half = this.bar % 2;
    const phraseRest = this.bar % 8 >= 6 && Math.random() < 0.6;
    if (!phraseRest) {
      for (const [ob, step, len] of s.motif) {
        if (ob < half * 4 || ob >= half * 4 + 4) continue;
        if (Math.random() > s.density + 0.3) continue;
        const st = step + (this.bar % 4 >= 2 ? (Math.random() < 0.5 ? 1 : -1) : 0);
        const note = this.yoNote(st, this.key);
        const when = t + (ob - half * 4) * B;
        if (s.lead === 0) this.piano.play(note + 12, when, 0.26, out, len * B + 0.5);
        else if (s.lead === 1) this.koto.play(note, when, 0.3, out, len * B + 1);
        else flute(this.eng, note, when, len * B * 0.95, 0.13, out);
      }
    }

    // a mythic koi nearby: the music opens up into a glassy, glittering arpeggio
    const myth = m.mythic ?? 0;
    if (myth > 0.15) {
      for (let i = 0; i < 8; i++) {
        if (Math.random() > 0.45 + myth * 0.5) continue;
        const note = this.yoNote(5 + ((i * 2 + this.bar) % 7), this.key) + 12;
        this.koto.play(Math.min(96, note), t + i * B * 0.5, 0.08 + myth * 0.12, out, B * 2);
      }
      if (this.bar % 2 === 0) pad(this.eng, chord.map(n => n + 24), t, B * 8, 0.12 * myth, out, 2600);
    }

    // soft lo-fi beat
    if (s.drums) {
      for (let bt = 0; bt < 4; bt++) {
        const tt = t + bt * B;
        if (bt === 0 || (bt === 2 && Math.random() < 0.6)) this.kick(tt);
        if (bt === 2 || (bt === 3 && Math.random() < 0.15)) this.rim(tt + (bt === 3 ? B * 0.5 : 0));
        this.hat(tt + B * 0.5 + B * 0.06, 0.6); // swung 8ths
        if (Math.random() < 0.3) this.hat(tt, 0.35);
      }
    }
  }

  private kick(t: number) {
    const c = this.eng.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g).connect(this.drumBus);
    o.start(t); o.stop(t + 0.4);
  }
  private rim(t: number) {
    const c = this.eng.ctx;
    const n = c.createBufferSource(); n.buffer = this.eng.noise();
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 1.2;
    const g = c.createGain();
    g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    n.connect(bp).connect(g).connect(this.drumBus);
    n.start(t, Math.random() * 2); n.stop(t + 0.15);
  }
  private hat(t: number, v: number) {
    const c = this.eng.ctx;
    const n = c.createBufferSource(); n.buffer = this.eng.noise();
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7000;
    const g = c.createGain();
    g.gain.setValueAtTime(0.05 * v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    n.connect(hp).connect(g).connect(this.drumBus);
    n.start(t, Math.random() * 2); n.stop(t + 0.07);
  }

  /** Short pentatonic pluck for UI feedback, in key with the music. */
  uiPluck(step: number, vel = 0.35, dest?: AudioNode) {
    this.koto.play(this.yoNote(step, this.key) + 12, this.eng.now + 0.005, vel, dest ?? this.eng.sfx, 1.2);
  }
}
