import { Ambience } from './ambience';
import { AudioEngine } from './engine';
import { renderBell, Sampler } from './instruments';
import { Music } from './music';

/** Facade over the audio system; safe to call before audio is unlocked. */
export class Sound {
  eng?: AudioEngine;
  music?: Music;
  amb?: Ambience;
  private bell?: Sampler;
  private vol = { music: 0.7, sfx: 0.8, amb: 0.7 };
  private swishCd = 0;

  /** Must be called from a user gesture (autoplay policies). */
  async unlock() {
    if (this.eng) { this.eng.resume(); return; }
    this.eng = new AudioEngine();
    this.eng.resume();
    this.applyVolumes();
    this.amb = new Ambience(this.eng);
    this.amb.start();
    this.music = new Music(this.eng);
    this.bell = new Sampler(this.eng, renderBell, 72, 96);
    await this.bell.build();
    await this.music.load();
    this.music.start();
    document.addEventListener('visibilitychange', () => {
      if (!this.eng) return;
      if (document.hidden) this.eng.ctx.suspend().catch(() => {}); else this.eng.resume();
    });
  }

  setVolumes(music: number, sfx: number, amb: number) {
    this.vol = { music, sfx, amb };
    this.applyVolumes();
  }
  private applyVolumes() { this.eng?.setVolumes(this.vol.music, this.vol.sfx, this.vol.amb); }

  /** soft koto pluck in key; `step` walks the pentatonic scale */
  tap(step = 2) { this.music?.uiPluck(step, 0.28); }

  chime(up = true) {
    if (!this.eng || !this.bell) return;
    const t = this.eng.now + 0.01;
    const seq = up ? [79, 84, 88] : [88, 84, 79];
    seq.forEach((m, i) => this.bell!.play(m, t + i * 0.07, 0.12, this.bellOut(0, 0.5), 1.4));
  }

  /** opening / closing a panel: a short, muted wooden tap (much softer than the chime) */
  menu(open: boolean) {
    if (!this.eng) return;
    const c = this.eng.ctx, t = this.eng.now + 0.005;
    const out = this.eng.out(this.eng.sfx, 0.09, 0, 0.12);
    const o = c.createOscillator();
    o.type = 'sine';
    const f = open ? 520 : 400;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(open ? f * 1.25 : f * 0.8, t + 0.06);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1200;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(lp).connect(g).connect(out);
    o.start(t); o.stop(t + 0.1);
  }

  /** water swish when the koi turns or accelerates hard */
  swish(intensity: number, pan = 0) {
    if (!this.eng || this.swishCd > 0) return;
    this.swishCd = 0.28;
    const c = this.eng.ctx, t = this.eng.now + 0.01;
    const out = this.eng.out(this.eng.sfx, 0.05 + intensity * 0.08, pan, 0.3);
    const n = c.createBufferSource(); n.buffer = this.eng.noise();
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(400, t); bp.frequency.exponentialRampToValueAtTime(1300 + intensity * 900, t + 0.18);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.06); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    n.connect(bp).connect(g).connect(out);
    n.start(t, Math.random() * 3); n.stop(t + 0.4);
  }

  /** meditation: a soft singing bowl at the start of each breath */
  bowl() {
    if (!this.eng) return;
    if (this.amb?.bowl()) return;               // the real bowl, once it has arrived
    this.bellAt(0, this.eng.now + 0.02, 0.05, 0, 0.95, -1);
    this.bellAt(4, this.eng.now + 0.04, 0.025, 0, 0.95, -1);
  }

  /** a big temple bell, struck under the water: deep, long, shimmering */
  templeBell() {
    if (!this.eng) return;
    if (this.amb?.templeBell(1, 0.5)) return;   // the real (deepened) gong, once it has arrived
    const t = this.eng.now + 0.02;
    for (const [s, v, o] of [[0, 0.16, -1], [2, 0.08, -1], [4, 0.06, 0], [0, 0.05, 0]] as const) this.bellAt(s, t, v, 0, 1, o);
  }

  /** a distant firework: a soft low thump arriving after the flash, sometimes a faint crackle */
  firework(delay: number, size = 1) {
    if (!this.eng) return;
    const c = this.eng.ctx, t = this.eng.now + delay;
    const out = this.eng.out(this.eng.amb, 0.2 * size, Math.random() * 1.2 - 0.6, 0.75);
    const s = c.createBufferSource(); s.buffer = this.eng.brown();
    const lp = c.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(380, t); lp.frequency.exponentialRampToValueAtTime(60, t + 0.9);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(1, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 1.4);
    s.connect(lp).connect(g).connect(out);
    s.start(t, Math.random() * 2); s.stop(t + 1.5);
    if (Math.random() < 0.55) {
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2600;
      const cg = c.createGain(); cg.gain.value = 0.2;
      hp.connect(cg).connect(out);
      const n = 12 + Math.floor(Math.random() * 18);
      for (let i = 0; i < n; i++) {
        const tt = t + 0.3 + Math.random() * 1.2;
        const src = c.createBufferSource(); src.buffer = this.eng.noise();
        const eg = c.createGain();
        eg.gain.setValueAtTime(0.3 + Math.random() * 0.5, tt); eg.gain.exponentialRampToValueAtTime(0.001, tt + 0.03);
        src.connect(eg).connect(hp);
        src.start(tt, Math.random() * 3); src.stop(tt + 0.04);
      }
    }
  }

  bubble() {
    if (!this.eng) return;
    const c = this.eng.ctx, t = this.eng.now + 0.01;
    const out = this.eng.out(this.eng.sfx, 0.035, Math.random() - 0.5, 0.4);
    const o = c.createOscillator();
    const f = 500 + Math.random() * 500;
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 2.5, t + 0.07);
    const g = c.createGain(); g.gain.setValueAtTime(0.8, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + 0.1);
  }

  /** shared output chains for bells (one per pan/reverb bucket) instead of three new nodes per note */
  private bellOuts = new Map<string, GainNode>();
  private bellOut(pan: number, send: number) {
    const key = `${Math.round(pan * 4)}|${Math.round(send * 4)}`;
    let o = this.bellOuts.get(key);
    if (!o) { o = this.eng!.out(this.eng!.sfx, 1, Math.round(pan * 4) / 4, Math.round(send * 4) / 4); this.bellOuts.set(key, o); }
    return o;
  }

  private bellAt(step: number, when: number, vel: number, pan = 0, send = 0.5, oct = 0) {
    if (!this.eng || !this.bell || !this.music) return;
    const m = this.music.note(step) + 12 + oct * 12;
    this.bell.play(Math.max(72, Math.min(100, m)), when, vel, this.bellOut(pan, send), 1.6);
  }

  /** soft ascending tones while befriending a koi (step 0..4) */
  captureTick(step: number, rarity: number) {
    if (!this.eng) return;
    this.bellAt(step + Math.min(3, rarity), this.eng.now + 0.01, 0.09 + rarity * 0.01);
  }

  /** completion flourish; rarer koi get longer, brighter cascades */
  captureDone(rarity: number) {
    if (!this.eng) return;
    const t = this.eng.now + 0.02;
    const n = 3 + rarity;
    for (let i = 0; i < n; i++) this.bellAt(i + rarity, t + i * (0.07 - rarity * 0.004), 0.16, (i % 2 ? 0.3 : -0.3), 0.6);
    this.music?.uiPluck(0, 0.3);
    this.music?.uiPluck(4, 0.25);
    if (rarity >= 4) for (let i = 0; i < 6 + rarity * 2; i++) this.bellAt(Math.floor(Math.random() * 6) + 5, t + 0.4 + Math.random() * 1.6, 0.05, Math.random() * 1.6 - 0.8, 0.8, 1);
  }

  /** the unmistakable twinkle of a mythic koi nearby (0..1 proximity) */
  shimmer(near: number) {
    if (!this.eng || Math.random() > 0.35 + near * 0.5) return;
    this.bellAt(Math.floor(Math.random() * 8) + 4, this.eng.now + Math.random() * 0.1, 0.02 + near * 0.06, Math.random() * 1.6 - 0.8, 0.9, 1);
  }

  levelUp() {
    if (!this.eng) return;
    const t = this.eng.now + 0.05;
    [0, 2, 4, 5, 7].forEach((s, i) => this.bellAt(s, t + i * 0.09, 0.14, 0, 0.6));
    this.chime(true);
  }

  /** a startled koi darts off */
  startle() {
    this.swishCd = 0;
    this.swish(1, Math.random() - 0.5);
  }

  update(dt: number) {
    this.swishCd = Math.max(0, this.swishCd - dt);
    this.amb?.update(dt);
  }
}

export const sound = new Sound();
