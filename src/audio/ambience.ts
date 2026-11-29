import type { AudioEngine } from './engine';

export interface AmbMood { daylight: number; rain: number; storm: number; wind: number; season: number; snow: number; stream: number }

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
  mood: AmbMood = { daylight: 1, rain: 0, storm: 0, wind: 0, season: 0, snow: 0, stream: 0 };
  private streamG: GainNode;
  private started = false;

  constructor(private eng: AudioEngine) {
    const c = eng.ctx;
    this.water = c.createGain(); this.water.gain.value = 0;
    this.rainG = c.createGain(); this.rainG.gain.value = 0;
    this.rainHiG = c.createGain(); this.rainHiG.gain.value = 0;
    this.windG = c.createGain(); this.windG.gain.value = 0;
    this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 500; this.windF.Q.value = 0.8;
    this.streamG = c.createGain(); this.streamG.gain.value = 0;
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

    // babbling stream: two bandpassed noise layers with a fast flutter
    const sn = c.createBufferSource(); sn.buffer = this.eng.noise(); sn.loop = true;
    const sb = c.createBiquadFilter(); sb.type = 'bandpass'; sb.frequency.value = 900; sb.Q.value = 0.9;
    const flutter = c.createOscillator(); flutter.frequency.value = 7.3;
    const fg = c.createGain(); fg.gain.value = 350;
    flutter.connect(fg).connect(sb.frequency);
    sn.connect(sb).connect(this.streamG).connect(this.eng.amb);
    sn.start(0, 1); flutter.start();
  }

  update(dt: number) {
    if (!this.started) return;
    const m = this.mood, t = this.eng.now;
    this.rainG.gain.setTargetAtTime(m.rain * 0.09, t, 0.8);
    this.streamG.gain.setTargetAtTime(m.stream * 0.12, t, 1.2);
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

  private thunderBuf?: AudioBuffer;

  /** Thunder heard together with the flash: a bright crack, then a long rolling rumble. */
  thunder(strength: number, near = 1) {
    const c = this.eng.ctx;
    const t = this.eng.now + 0.01;
    const out = this.eng.out(this.eng.amb, 0.9 * strength, Math.random() - 0.5, 0.6);
    this.thunderBuf ??= this.eng.brown();
    // crack: bright noise burst (audible even on phone speakers)
    const cr = c.createBufferSource(); cr.buffer = this.eng.noise();
    const hp = c.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 1800 + 1200 * near; hp.Q.value = 0.6;
    const cg = c.createGain();
    cg.gain.setValueAtTime(0, t); cg.gain.linearRampToValueAtTime(0.5 * near, t + 0.01);
    cg.gain.setTargetAtTime(0.12, t + 0.05, 0.08); cg.gain.setTargetAtTime(0, t + 0.35, 0.3);
    cr.connect(hp).connect(cg).connect(out);
    cr.start(t, Math.random() * 3); cr.stop(t + 1.6);
    // rumble: mid-range roll (phones) + deep body (headphones), with a few after-rolls
    const n = c.createBufferSource(); n.buffer = this.thunderBuf;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, t); lp.frequency.exponentialRampToValueAtTime(160, t + 4);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.06);
    let k = t + 0.4;
    for (let i = 0; i < 2 + Math.floor(Math.random() * 3); i++) {
      g.gain.setTargetAtTime(0.35 + Math.random() * 0.4, k, 0.15);
      k += 0.4 + Math.random() * 0.7;
    }
    g.gain.setTargetAtTime(0, k, 1.2);
    n.connect(lp).connect(g).connect(out);
    n.start(t, Math.random() * 2); n.stop(t + 8);
  }
}
