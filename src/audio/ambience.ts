import { diag } from '../core/diag';
import type { AudioEngine } from './engine';

export interface AmbMood { daylight: number; rain: number; storm: number; wind: number; season: number; snow: number; stream: number; beach: number; deep: number;
  /** inside the crystal cave, 0..1: muffled, with an echo */ cave: number; dayT: number }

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
  mood: AmbMood = { daylight: 1, rain: 0, storm: 0, wind: 0, season: 0, snow: 0, stream: 0, beach: 0, deep: 0, cave: 0, dayT: 0.3 };
  private started = false;
  // real recordings (all CC0, BigSoundBank): gulls on the beach, cicadas on summer days, field
  // crickets on autumn nights, wind bells, the temple bell at dawn and dusk, a singing bowl.
  // Fetched the first time they are needed; loops get a baked-in crossfade so they never click.
  private bufs = new Map<string, AudioBuffer | null>();
  private loops = new Map<string, GainNode>();
  private nextFurin = 4;
  private lastDayT = -1;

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

  /** a recording, once it has arrived (starts fetching it the first time) */
  private buf(name: string): AudioBuffer | null {
    const b = this.bufs.get(name);
    if (b !== undefined) return b;
    this.bufs.set(name, null);
    const t0 = performance.now();
    diag.load('sound', 'fetch', { name });
    fetch(`${import.meta.env.BASE_URL}sfx/${name}.mp3`).then(r => r.arrayBuffer()).then(a => this.eng.ctx.decodeAudioData(a))
      .then(d => { this.bufs.set(name, d); diag.load('sound', 'ready', { name, ms: Math.round(performance.now() - t0), s: Math.round(d.duration) }); })
      .catch(e => { diag.load('sound', 'failed', { name, e: String(e).slice(0, 120) }); /* offline: that sound just stays silent */ });
    return null;
  }

  /** set the level of a looping recording (started, seamless, the first time it is heard) */
  private loop(name: string, level: number, t: number, fade = 1.5) {
    let g = this.loops.get(name);
    if (!g) {
      if (level < 0.005) return;
      const b = this.buf(name);
      if (!b) return;
      const c = this.eng.ctx;
      // fold the last seconds onto the start so the loop has no seam
      const X = Math.floor(b.sampleRate * Math.min(2.5, b.duration / 6)), L = b.length - X;
      for (let ch = 0; ch < b.numberOfChannels; ch++) {
        const d = b.getChannelData(ch);
        for (let i = 0; i < X; i++) { const k = i / X; d[i] = d[i] * k + d[L + i] * (1 - k); }
      }
      const src = c.createBufferSource(); src.buffer = b; src.loop = true;
      src.loopStart = 0; src.loopEnd = L / b.sampleRate;
      g = c.createGain(); g.gain.value = 0;
      src.connect(g).connect(this.eng.amb);
      src.start(0, Math.random() * src.loopEnd);
      this.loops.set(name, g);
    }
    g.gain.setTargetAtTime(level, t, fade);
  }

  /** play a recording once: pitch (`rate`), pan, reverb send, optional lowpass, `when` from now */
  private once(name: string, gain: number, rate = 1, pan = 0, send = 0.4, lowpass = 0, when = 0) {
    const b = this.buf(name);
    if (!b) return false;
    const c = this.eng.ctx;
    const src = c.createBufferSource(); src.buffer = b; src.playbackRate.value = rate;
    const out = this.eng.out(this.eng.amb, gain, pan, send);
    if (lowpass) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lowpass; src.connect(f).connect(out); }
    else src.connect(out);
    src.start(this.eng.now + 0.02 + when);
    return true;
  }

  /** the singing bowl (meditation); false while the recording is still on its way */
  bowl() { return this.once('bowl', 0.22, 1, 0, 0.7); }

  /** starts fetching recordings ahead of their first use (a fireworks show about to begin) */
  warm(names: string[]) { for (const n of names) this.buf(n); }

  /**
   * The fireworks' own limiter, before the ambience bus: the big bursts can be played much louder
   * (their body and echo come out far stronger) while their first crack, and several bursts on top
   * of each other, stay clear of clipping.
   */
  private fwBus: AudioNode | null = null;
  private fireworkBus() {
    if (this.fwBus) return this.fwBus;
    const c = this.eng.ctx, k = c.createDynamicsCompressor();
    k.threshold.value = -3; k.knee.value = 3; k.ratio.value = 12; k.attack.value = 0.002; k.release.value = 0.2;
    k.connect(this.eng.amb);
    return (this.fwBus = k);
  }

  /** one recording into the fireworks' limiter (and the shared reverb), `when` seconds from now */
  private fwPlay(name: string, gain: number, rate: number, pan: number, send: number, when: number) {
    const b = this.buf(name);
    if (!b) return false;
    const c = this.eng.ctx;
    const src = c.createBufferSource(); src.buffer = b; src.playbackRate.value = rate;
    const g = c.createGain(); g.gain.value = gain;
    const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
    src.connect(g).connect(p).connect(this.fireworkBus());
    if (send > 0) { const sg = c.createGain(); sg.gain.value = send * Math.min(gain, 1.5); p.connect(sg).connect(this.eng.sendOf(this.eng.amb)); }
    src.start(this.eng.now + 0.01 + when);
    return true;
  }

  /**
   * A firework, heard the moment it bursts: a real burst recorded at the Cauterets fireworks (its
   * echo off the valley included), with a crackling tail recorded in Polinyà de Xúquer for crackling
   * shells. `size` is how wide it opens (1 for an ordinary shell, up to about 2.6 for the biggest):
   * the wider, the much louder, the deeper and the fuller (the widest get a second boom under the
   * first). `pan`: where it burst across the screen (-1 left, 1 right). False while the recordings
   * are still on their way.
   */
  firework(size: number, crackle: boolean, pan: number) {
    const w = Math.max(0.4, Math.min(2.8, size));
    const gain = Math.min(5, 1.3 * Math.pow(w, 1.7));
    const big = w >= 1.6;
    const boom = big ? (Math.random() < 0.6 ? 6 : 5) : 1 + Math.floor(Math.random() * 5);
    const rate = Math.max(0.8, Math.min(1.1, 1.13 - 0.13 * w)) * (0.97 + Math.random() * 0.06);
    if (!this.fwPlay(`fw-boom${boom}`, gain, rate, pan, 0.35, 0)) return false;
    // the widest: a second, deeper boom right under the first
    if (big) this.fwPlay(`fw-boom${Math.random() < 0.5 ? 2 : 1}`, gain * 0.55, rate * 0.88, pan * 0.8, 0.3, 0.03);
    if (crackle) this.fwPlay(`fw-crackle${1 + Math.floor(Math.random() * 3)}`, Math.min(3, 0.9 * Math.pow(w, 1.3)), 0.95 + Math.random() * 0.1, pan, 0.3, 0.45 + Math.random() * 0.4);
    return true;
  }

  /** a big temple bell: the gong, slowed down into a deep, long hum, far off */
  templeBell(strikes = 1, vol = 0.42) {
    let ok = false;
    for (let i = 0; i < strikes; i++) ok = this.once('gong', vol * (i ? 0.85 : 1), 0.52, 0.25, 0.95, 1100, i * 7) || ok;
    return ok;
  }

  update(dt: number) {
    if (!this.started) return;
    const m = this.mood, t = this.eng.now;
    // gulls mostly by day, hushed by rain and storms
    this.loop('gulls', m.beach * 0.55 * (0.25 + 0.75 * m.daylight) * (1 - m.rain * 0.6) * (1 - m.storm * 0.5), t);
    // cicadas in the heat of summer days; field crickets on autumn nights (a few on summer nights)
    const dry = (1 - m.rain) * (1 - m.storm);
    const hot = m.season === 1 ? Math.max(0, (m.daylight - 0.55) / 0.45) : 0;
    this.loop('cicadas', hot * dry * 0.3 * (1 - m.deep * 0.7), t, 3);
    const nightK = Math.max(0, (0.6 - m.daylight) / 0.6);
    this.loop('crickets', nightK * dry * (m.season === 2 ? 0.3 : m.season === 1 ? 0.12 : 0) * (1 - m.deep * 0.7), t, 3);
    // wind bells (spring and summer): a ding now and then, little clusters when the wind gusts
    this.nextFurin -= dt;
    if (this.nextFurin <= 0) {
      this.nextFurin = 5 + Math.random() * 12;
      const warm = m.season === 1 ? 1 : m.season === 0 ? 0.5 : 0;
      if (warm && m.daylight > 0.25 && Math.random() < warm * (0.5 + m.wind) * (1 - m.rain * 0.7)) {
        const n = Math.random() < 0.35 ? 2 + Math.floor(Math.random() * 2) : 1, pan = Math.random() * 1.4 - 0.7;
        for (let i = 0; i < n; i++) {
          const name = Math.random() < 0.45 ? 'furin1' : Math.random() < 0.6 ? 'furin2' : 'chime';
          this.once(name, 0.08 + Math.random() * 0.08, 0.92 + Math.random() * 0.3, pan, 0.55, 0, i * (0.25 + Math.random() * 0.5));
        }
      }
    }
    // the temple bell rings three times at dawn and at dusk
    if (this.lastDayT >= 0) {
      const crossed = (at: number) => this.lastDayT < at && m.dayT >= at;
      if (crossed(0.255) || crossed(0.745)) this.templeBell(3, 0.36);
    }
    this.lastDayT = m.dayT;
    // deep water muffles everything; snow felts the world; the crystal cave's rock muffles it too,
    // and makes it ring (the rain outside is still heard, through the rock)
    const muf = Math.max(m.deep * 0.85, m.snow * 0.45, m.cave * 0.62);
    this.eng.muffle.frequency.setTargetAtTime(20000 * Math.pow(0.06, muf), t, 1.2);
    this.eng.cave.gain.setTargetAtTime(m.cave * 0.6, t, 1.2);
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
      if (m.daylight < 0.4 && m.season < 2 && Math.random() < dryness) this.cricket();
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
