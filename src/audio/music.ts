import type { AudioEngine } from './engine';
import { renderKoto, Sampler } from './instruments';
import { cello, hyoshigi, renderRin, shakuhachi, sho, taiko, tsuzumi } from './japanese';

export interface Mood { night: number; rain: number; storm: number; season: number /* 0..3 */; mythic?: number /* 0..1 proximity */ }

// Japanese pentatonic scales (semitones above the key)
const YO = [0, 2, 5, 7, 9];        // bright, folk-like
const MIYAKO = [0, 1, 5, 7, 8];    // in-scale: soft, introspective (nights / autumn / winter)
const KEYS = [62, 64, 57, 60];     // spring D, summer E, autumn A, winter C

interface Section {
  scale: number[];
  drone: boolean; sho: boolean; koto: number; flute: number; celloLine: boolean; perc: number;
  phrase: [number, number, number][]; // [beatOffset, scaleStep, lengthBeats] over 4 bars
}

/**
 * Generative, never-repeating score built only from Japanese-style instruments:
 * shakuhachi melodies with long breaths and silences (ma), bowed low strings, shō clusters,
 * koto answers, rin bowls and very soft taiko / tsuzumi / hyōshigi percussion.
 */
export class Music {
  private koto: Sampler;
  private rin: Sampler;
  private input: GainNode;
  private perc: GainNode;
  private timer = 0;
  private nextBar = 0;
  private bar = 0;
  private bpm = 58;
  private key = 62;
  private sec!: Section;
  mood: Mood = { night: 0, rain: 0, storm: 0, season: 0 };
  running = false;

  constructor(private eng: AudioEngine) {
    const c = eng.ctx;
    this.koto = new Sampler(eng, renderKoto, 45, 90);
    this.rin = new Sampler(eng, renderRin, 60, 84);
    const tone = c.createBiquadFilter();
    tone.type = 'lowpass'; tone.frequency.value = 6000;
    tone.connect(eng.music);
    const dry = c.createGain(); dry.gain.value = 0.8; dry.connect(tone);
    const wet = c.createGain(); wet.gain.value = 0.7; wet.connect(eng.sendOf(eng.music));
    this.input = c.createGain();
    this.input.connect(dry); this.input.connect(wet);
    this.perc = c.createGain(); this.perc.gain.value = 0.8;
    this.perc.connect(this.input);
  }

  async load() {
    await this.koto.build();
    await this.rin.build();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.nextBar = this.eng.now + 0.5;
    this.newSection();
    this.timer = window.setInterval(() => this.schedule(), 150);
  }

  stop() { this.running = false; clearInterval(this.timer); }

  private beat() { return 60 / this.bpm; }

  /** Pentatonic note `step` above the current key (public for SFX that stay in key). */
  note(step: number): number { return this.scaleNote(step, this.key, this.sec?.scale ?? YO); }

  private scaleNote(step: number, base: number, scale: number[]): number {
    const o = Math.floor(step / 5), i = ((step % 5) + 5) % 5;
    return base + 12 + scale[i] + o * 12;
  }

  private newSection() {
    const m = this.mood, r = Math.random;
    this.key = KEYS[Math.round(m.season) % 4];
    const dark = m.night > 0.5 || m.season >= 2;
    this.sec = {
      scale: dark && r() < 0.6 ? MIYAKO : YO,
      drone: r() < 0.9,
      sho: r() < 0.7 || m.night > 0.6,
      koto: r() < 0.1 ? 0 : 0.45 + r() * 0.4 + m.rain * 0.2,
      flute: r() < 0.2 ? 0 : 0.55 + r() * 0.35,
      celloLine: r() < 0.7,
      perc: m.night > 0.7 ? 0.25 + r() * 0.3 : r() < 0.2 ? 0 : 0.5 + r() * 0.5 + m.storm * 0.4,
      phrase: this.makePhrase(),
    };
  }

  /** A slow, breathing melody over 4 bars: long notes, small steps, and silences. */
  private makePhrase(): [number, number, number][] {
    const out: [number, number, number][] = [];
    let step = 2 + Math.floor(Math.random() * 3);
    let b = Math.random() < 0.5 ? 0 : 1;
    while (b < 14) {
      const len = [1, 2, 2, 3, 4][Math.floor(Math.random() * 5)];
      out.push([b, step, len]);
      step += [-2, -1, -1, 0, 1, 1, 2][Math.floor(Math.random() * 7)];
      step = Math.max(0, Math.min(8, step));
      b += len + (Math.random() < 0.45 ? [1, 2][Math.floor(Math.random() * 2)] : 0); // ma: room to breathe
    }
    return out;
  }

  private schedule() {
    if (!this.running) return;
    const ahead = this.eng.now + 0.8;
    while (this.nextBar < ahead) {
      this.playBar(this.nextBar);
      this.nextBar += this.beat() * 4;
      this.bar++;
      if (this.bar % 8 === 0) this.newSection();
    }
  }

  private playBar(t: number) {
    const B = this.beat(), m = this.mood, s = this.sec, out = this.input;
    const sc = s.scale, key = this.key;
    const n = (step: number, oct = 0) => this.scaleNote(step, key, sc) + oct * 12;
    const barInPhrase = this.bar % 4;

    // bowed low strings: a deep drone (root + fifth) every 2 bars
    if (s.drone && this.bar % 2 === 0) {
      cello(this.eng, key - 12, t, B * 8, 0.2, out);
      if (Math.random() < 0.7) cello(this.eng, key - 5, t + B * 0.5, B * 7, 0.13, out);
    }
    // cello counter-line: slow notes in the low register
    if (s.celloLine && Math.random() < 0.85) {
      const st = [0, 1, 2, 3, 4][Math.floor(Math.random() * 5)];
      cello(this.eng, n(st, -1), t + B * (Math.random() < 0.5 ? 0 : 1), B * 3, 0.18, out);
    }
    // shō: airy cluster held for 4 bars
    if (s.sho && this.bar % 4 === 0) sho(this.eng, [n(0), n(1), n(3), n(5)], t, B * 16, 0.26 + m.night * 0.08, out);

    // shakuhachi phrase (4 bars), stated on bars 0-3 and varied on 4-7, with rests
    if (s.flute > 0 && !(this.bar % 8 >= 6 && Math.random() < 0.5)) {
      const vary = this.bar % 8 >= 4;
      for (const [ob, step, len] of s.phrase) {
        if (ob < barInPhrase * 4 || ob >= barInPhrase * 4 + 4) continue;
        if (Math.random() > s.flute) continue;
        const st = vary && Math.random() < 0.35 ? step + (Math.random() < 0.5 ? 1 : -1) : step;
        shakuhachi(this.eng, n(st), t + (ob - barInPhrase * 4) * B, len * B * 0.95, 0.09, out);
      }
    }

    // koto: answers in the gaps with short plucks and the occasional upward sweep
    if (s.koto > 0) {
      if (Math.random() < 0.25) {
        const start = Math.floor(Math.random() * 3);
        for (let i = 0; i < 5; i++) this.koto.play(n(start + i), t + B * 2 + i * 0.09, 0.3, out, 2);
      } else {
        // gentle ostinato: plucks on most beats, low and high register alternating
        for (let bt = 0; bt < 4; bt++) {
          if (Math.random() > 0.35 + s.koto * 0.5) continue;
          const low = bt % 2 === 0;
          this.koto.play(n(Math.floor(Math.random() * 5) + (low ? -2 : 2)), t + bt * B + (Math.random() < 0.3 ? B * 0.5 : 0), 0.26 + Math.random() * 0.08, out, 2.2);
        }
      }
    }

    // rin bowl at the start of each 8-bar section, sometimes mid-section
    if (this.bar % 8 === 0 || (this.bar % 8 === 4 && Math.random() < 0.5)) this.rin.play(n(0), t, 0.4, out, 6);

    // percussion: sparse, soft, never a drum kit
    if (s.perc > 0) {
      const pv = s.perc;
      if (barInPhrase === 0 || Math.random() < 0.3 * pv) taiko(this.eng, t, 0.4 * pv, this.perc);
      if (Math.random() < 0.7 * pv) tsuzumi(this.eng, t + B * 1.5, 0.26 * pv, this.perc);
      if (Math.random() < 0.5 * pv) tsuzumi(this.eng, t + B * 2.5, 0.2 * pv, this.perc, true);
      if (barInPhrase === 3 && Math.random() < 0.7 * pv) { hyoshigi(this.eng, t + B * 3, 0.2 * pv, this.perc); hyoshigi(this.eng, t + B * 3.5, 0.16 * pv, this.perc); }
    }

    // a mythic koi nearby: glittering high koto and a bright rin shimmer
    const myth = m.mythic ?? 0;
    if (myth > 0.15) {
      for (let i = 0; i < 8; i++) {
        if (Math.random() > 0.45 + myth * 0.5) continue;
        this.koto.play(Math.min(90, n(5 + ((i * 2 + this.bar) % 7))), t + i * B * 0.5, 0.06 + myth * 0.1, out, 1.8);
      }
      if (this.bar % 2 === 0) this.rin.play(n(2), t + B, 0.08 * myth, out, 5);
    }
  }

  /** Short pentatonic koto pluck for UI feedback, in key with the music. */
  uiPluck(step: number, vel = 0.35, dest?: AudioNode) {
    this.koto.play(this.note(step), this.eng.now + 0.005, vel, dest ?? this.eng.sfx, 1.2);
  }
}
