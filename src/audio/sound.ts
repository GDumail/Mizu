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
    seq.forEach((m, i) => this.bell!.play(m, t + i * 0.07, 0.12, this.eng!.out(this.eng!.sfx, 1, 0, 0.5), 1.4));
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

  update(dt: number) {
    this.swishCd = Math.max(0, this.swishCd - dt);
    this.amb?.update(dt);
  }
}

export const sound = new Sound();
