import type { AudioEngine } from './engine';

export interface AmbMood { daylight: number; rain: number; storm: number; wind: number; season: number; snow: number; stream: number; beach: number }

/** Living soundscape: water bed, rain, birds by day, crickets & frogs by night, wind gusts. */
export class Ambience {
  private water: GainNode;
  private rainG: GainNode;
  private rainHiG: GainNode;
  private windG: GainNode;
  private windF: BiquadFilterNode;
  private nextBird = 3;
  private nextCricket = 1;
  private nextFrog = 6;
  private nextDrop = 0;
  mood: AmbMood = { daylight: 1, rain: 0, storm: 0, wind: 0, season: 0, snow: 0, stream: 0, beach: 0 };
  private started = false;
  // beaches: a real recording of gulls (CC0, "Gulls on the Harbor" by Joseph Sardin, BigSoundBank),
  // fetched the first time a beach is near and looped with a baked-in crossfade
  private gullG: GainNode | null = null;
  private gullLoading = false;

  constructor(private eng: AudioEngine) {
    const c = eng.ctx;
    this.water = c.createGain(); this.water.gain.value = 0;
    this.rainG = c.createGain(); this.rainG.gain.value = 0;
    this.rainHiG = c.createGain(); this.rainHiG.gain.value = 0;
    this.windG = c.createGain(); this.windG.gain.value = 0;
    this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 500; this.windF.Q.value = 0.8;
  }

  start() {
    if (this.started) return;
    this.started = true;
    const c = this.eng.ctx;
    const brown = this.eng.brown();
    // gentle water lapping: brown noise, lowpassed, slowly modulated
    const w = c.createBufferSource(); w.buffer = brown; w.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.13;
    const lfoG = c.createGain(); lfoG.gain.value = 0.05;
    lfo.connect(lfoG).connect(this.water.gain);
    w.connect(lp).connect(this.water).connect(this.eng.amb);
    this.water.gain.value = 0.16;
    w.start(); lfo.start();

    // rain: body + hiss
    const n = this.eng.noise();
    const r1 = c.createBufferSource(); r1.buffer = n; r1.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1300; bp.Q.value = 0.5;
    r1.connect(bp).connect(this.rainG).connect(this.eng.amb);
    const r2 = c.createBufferSource(); r2.buffer = brown; r2.loop = true;
    const lp2 = c.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 900;
    r2.connect(lp2).connect(this.rainHiG).connect(this.eng.amb);
    r1.start(); r2.start();

    // wind
    const wn = c.createBufferSource(); wn.buffer = brown; wn.loop = true;
    wn.connect(this.windF).connect(this.windG).connect(this.eng.amb);
    wn.start(0, 2);
  }

  private async loadGulls() {
    this.gullLoading = true;
    try {
      const c = this.eng.ctx;
      const res = await fetch(`${import.meta.env.BASE_URL}sfx/gulls.mp3`);
      const buf = await c.decodeAudioData(await res.arrayBuffer());
      // fold the last seconds onto the start so the loop has no seam
      const X = Math.floor(buf.sampleRate * 2.5), L = buf.length - X;
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < X; i++) { const k = i / X; d[i] = d[i] * k + d[L + i] * (1 - k); }
      }
      const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
      src.loopStart = 0; src.loopEnd = L / buf.sampleRate;
      const g = c.createGain(); g.gain.value = 0;
      src.connect(g).connect(this.eng.amb);
      src.start(0, Math.random() * src.loopEnd);
      this.gullG = g;
    } catch { /* offline or decode failure: beaches just stay quieter */ }
  }

  update(dt: number) {
    if (!this.started) return;
    const m = this.mood, t = this.eng.now;
    if (m.beach > 0.02 && !this.gullLoading) void this.loadGulls();
    // gulls mostly by day, hushed by rain and storms
    if (this.gullG) this.gullG.gain.setTargetAtTime(m.beach * 0.55 * (0.25 + 0.75 * m.daylight) * (1 - m.rain * 0.6) * (1 - m.storm * 0.5), t, 1.5);
    this.rainG.gain.setTargetAtTime(m.rain * 0.09, t, 0.8);
    this.rainHiG.gain.setTargetAtTime(m.rain * 0.35 + m.storm * 0.25, t, 0.8);
    const windAmt = 0.04 + m.wind * 0.22 + m.snow * 0.12 + m.storm * 0.15;
    this.windG.gain.setTargetAtTime(windAmt * (0.6 + 0.4 * Math.sin(t * 0.21) * Math.sin(t * 0.07)), t, 1.2);
    this.windF.frequency.setTargetAtTime(380 + 300 * (0.5 + 0.5 * Math.sin(t * 0.13)), t, 1);

    const dryness = 1 - m.rain;
    const cold = m.season === 3 ? 0.25 : 1;
    this.nextBird -= dt;
    if (this.nextBird <= 0) {
      this.nextBird = 1.2 + Math.random() * 4.5;
      if (m.daylight > 0.35 && Math.random() < (0.25 + 0.75 * dryness) * cold) {
        this.bird();
        // another bird sometimes answers from the other side
        if (Math.random() < 0.4) setTimeout(() => this.bird(), 500 + Math.random() * 1400);
      }
    }
    this.nextCricket -= dt;
    if (this.nextCricket <= 0) {
      this.nextCricket = 0.6 + Math.random() * 1.6;
      if (m.daylight < 0.4 && m.season < 3 && Math.random() < dryness) this.cricket();
    }
    this.nextFrog -= dt;
    if (this.nextFrog <= 0) {
      this.nextFrog = 5 + Math.random() * 14;
      if ((m.daylight < 0.5 || m.rain > 0.3) && (m.season === 0 || m.season === 1)) this.frog();
    }
    this.nextDrop -= dt;
    if (this.nextDrop <= 0) {
      this.nextDrop = 0.05 + Math.random() * (0.5 / Math.max(0.05, m.rain));
      if (m.rain > 0.1) this.drop(0.04 + m.rain * 0.05);
    }
  }

  private bird() {
    const c = this.eng.ctx;
    const t0 = this.eng.now + 0.05;
    const pan = Math.random() * 1.6 - 0.8;
    const out = this.eng.out(this.eng.amb, 0.07 + Math.random() * 0.05, pan, 0.35);
    // five songbirds: quick chirps, slow whistles, rising trill, warbler, two-tone cuckoo-like call
    const species = Math.floor(Math.random() * 5);
    const notes = species === 4 ? 2 : species === 3 ? 6 + Math.floor(Math.random() * 6) : 2 + Math.floor(Math.random() * 5);
    const base = species === 4 ? 1100 + Math.random() * 300 : species === 1 ? 2000 + Math.random() * 900 : 2600 + Math.random() * 1700;
    const gap = [0.11, 0.24, 0.08, 0.055, 0.32][species];
    for (let i = 0; i < notes; i++) {
      const t = t0 + i * gap;
      const o = c.createOscillator();
      o.type = 'sine';
      const f = species === 4 ? base * (i === 0 ? 1.26 : 1) : base * (species === 2 ? 1 + i * 0.08 : species === 3 ? 1 + Math.sin(i * 1.7) * 0.18 : 1 + Math.random() * 0.15);
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * (species === 1 ? 0.7 : species === 4 ? 0.97 : 1.35), t + (species === 4 ? 0.2 : 0.07));
      const g = c.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(1, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + (species === 1 ? 0.18 : 0.08));
      o.connect(g).connect(out);
      o.start(t); o.stop(t + 0.25);
    }
  }

  private cricket() {
    const c = this.eng.ctx;
    const t0 = this.eng.now + 0.02;
    const out = this.eng.out(this.eng.amb, 0.018, Math.random() * 1.6 - 0.8, 0.2);
    const o = c.createOscillator();
    o.frequency.value = 4200 + Math.random() * 900;
    const g = c.createGain(); g.gain.value = 0;
    const pulses = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < pulses; i++) {
      const t = t0 + i * 0.045;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.008); g.gain.linearRampToValueAtTime(0, t + 0.03);
    }
    o.connect(g).connect(out);
    o.start(t0); o.stop(t0 + pulses * 0.05 + 0.05);
  }

  private frog() {
    const c = this.eng.ctx;
    const t0 = this.eng.now + 0.02;
    const out = this.eng.out(this.eng.amb, 0.07, Math.random() * 1.4 - 0.7, 0.4);
    const croaks = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < croaks; i++) {
      const t = t0 + i * 0.32;
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(130 + Math.random() * 40, t); o.frequency.linearRampToValueAtTime(95, t + 0.16);
      const am = c.createOscillator(); am.frequency.value = 38;
      const amG = c.createGain(); amG.gain.value = 0.5;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 600; bp.Q.value = 2;
      const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.8, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      am.connect(amG).connect(g.gain);
      o.connect(bp).connect(g).connect(out);
      o.start(t); am.start(t); o.stop(t + 0.25); am.stop(t + 0.25);
    }
  }

  /** a single droplet "plip" on the water */
  drop(vol = 0.06) {
    const c = this.eng.ctx;
    const t = this.eng.now + 0.01;
    const out = this.eng.out(this.eng.amb, vol, Math.random() * 1.8 - 0.9, 0.25);
    const o = c.createOscillator();
    const f = 900 + Math.random() * 1400;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 2.2, t + 0.04);
    const g = c.createGain(); g.gain.setValueAtTime(0.7, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + 0.08);
  }

  /**
   * Thunder modelled like the real thing (N-wave model, cf. Farnell's "Designing Sound" and
   * Fineberg/Walters/Reiss 2022): every strike renders a fresh buffer made of
   *  - a tearing crackle: a burst of very short N-wave impulses (close strikes only),
   *  - the main clap: one large N-wave,
   *  - a rolling rumble: hundreds of longer N-waves grouped in 3-5 "rolls" that fade out,
   * then plays it with a random pitch through a distance low-pass and a few ground/hill echoes.
   */
  thunder(strength: number) {
    const c = this.eng.ctx, sr = c.sampleRate;
    const near = Math.random(); // 0 far … 1 overhead
    const dur = 5 + Math.random() * 4;
    const len = Math.floor(sr * dur);
    const buf = c.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const nwave = (at: number, ms: number, amp: number) => {
      const s0 = Math.floor(at * sr), L = Math.max(4, Math.floor((ms / 1000) * sr));
      for (let i = 0; i < L && s0 + i < len; i++) {
        const t = i / L;
        const edge = Math.min(1, t * 12, (1 - t) * 12); // soften the corners
        d[s0 + i] += amp * (1 - 2 * t) * edge;
      }
    };
    // tearing crackle (close strikes): accelerating then thinning burst of sharp impulses
    if (near > 0.3) {
      let t = 0.01;
      const n = 20 + Math.floor(Math.random() * 30);
      for (let i = 0; i < n && t < 0.5; i++) {
        nwave(t, 0.8 + Math.random() * 3, 0.5 + Math.random() * 0.5);
        t += Math.random() * Math.random() * 0.035;
      }
    }
    // the main clap
    nwave(0.02 + Math.random() * 0.03, 9 + Math.random() * 8, 1);
    nwave(0.05 + Math.random() * 0.04, 24 + Math.random() * 18, 0.8); // deep body under the clap
    // rolling rumble: a few rolls, each a cluster of longer N-waves
    const rolls = 3 + Math.floor(Math.random() * 3);
    for (let r = 0; r < rolls; r++) {
      const centre = 0.15 + (r / rolls) * dur * 0.6 + Math.random() * 0.4;
      const rollAmp = Math.exp(-centre / (dur * 0.38)) * (0.6 + Math.random() * 0.4);
      const count = 50 + Math.floor(Math.random() * 70);
      for (let i = 0; i < count; i++) {
        const g = (Math.random() + Math.random() + Math.random() - 1.5) * 0.45; // ~gaussian spread
        const at = Math.max(0.03, centre + g * (0.6 + r * 0.25));
        if (at > dur - 0.2) continue;
        // mostly mid-length waves (audible on phone speakers), some long ones for the deep roll
        const ms = Math.random() < 0.7 ? 3 + Math.random() * 12 : 15 + Math.random() * 35;
        nwave(at, ms, rollAmp * (0.25 + Math.random() * 0.75) * Math.exp(-at / dur));
      }
    }
    let peak = 0;
    for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
    for (let i = 0; i < len; i++) d[i] /= peak || 1;

    const t0 = this.eng.now + 0.01;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.82 + Math.random() * 0.36; // a different pitch for every strike
    // distance: far strikes are duller and quieter, the rumble darkens as it rolls away
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.5;
    const top = 1400 + near * 4000;
    lp.frequency.setValueAtTime(top, t0);
    lp.frequency.exponentialRampToValueAtTime(320 + near * 300, t0 + dur * 0.85);
    // presence around 200-500 Hz so the roll is heard on phone speakers, not only felt on headphones
    const body = c.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 260; body.Q.value = 0.7; body.gain.value = 9;
    const out = this.eng.out(this.eng.amb, (1.1 + 0.6 * near) * strength, Math.random() * 1.2 - 0.6, 0.55);
    src.connect(lp).connect(body).connect(out);
    // echoes off the ground and distant hills
    for (let e = 0; e < 3; e++) {
      const dl = c.createDelay(3); dl.delayTime.value = 0.25 + e * 0.35 + Math.random() * 0.5;
      const eg = c.createGain(); eg.gain.value = 0.32 / (e + 1.4);
      const ef = c.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 600 - e * 120;
      body.connect(dl).connect(ef).connect(eg).connect(out);
    }
    src.start(t0);
    src.stop(t0 + dur / src.playbackRate.value + 0.5);
  }
}
