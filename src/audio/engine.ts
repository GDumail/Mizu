/** Core Web Audio graph: master → compressor, with music / sfx / ambience buses and a shared reverb. */
export class AudioEngine {
  ctx: AudioContext;
  master: GainNode;
  music: GainNode;
  sfx: GainNode;
  amb: GainNode;
  reverb: ConvolverNode;
  reverbSend: GainNode;
  /** each bus's way into the reverb, at the bus's own volume (so muting a bus mutes its echo too) */
  private sends = new Map<AudioNode, GainNode>();
  /** lowpass over everything: muffled sound under deep water, felted under the snow */
  muffle: BiquadFilterNode;
  /** how much of everything also rings in the crystal cave (its echo, 0 outside) */
  cave: GainNode;
  private noiseBuf?: AudioBuffer;

  constructor() {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'playback' });
    const c = this.ctx;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.3;
    this.master = c.createGain();
    this.master.gain.value = 0.9;
    this.muffle = c.createBiquadFilter();
    this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000; this.muffle.Q.value = 0.4;
    this.master.connect(this.muffle).connect(comp).connect(c.destination);
    this.cave = c.createGain();
    this.cave.gain.value = 0;
    const caveVerb = c.createConvolver();
    caveVerb.buffer = this.echo();
    this.master.connect(this.cave).connect(caveVerb).connect(this.muffle);
    this.music = c.createGain(); this.sfx = c.createGain(); this.amb = c.createGain();
    for (const b of [this.music, this.sfx, this.amb]) b.connect(this.master);
    this.reverb = c.createConvolver();
    this.reverb.buffer = this.impulse(3.6, 2.4);
    this.reverbSend = c.createGain();
    this.reverbSend.gain.value = 1;
    this.reverbSend.connect(this.reverb).connect(this.master);
    for (const b of [this.music, this.sfx, this.amb]) { const s = c.createGain(); s.connect(this.reverbSend); this.sends.set(b, s); }
  }

  get now() { return this.ctx.currentTime; }

  resume() { if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }

  private primed = false;
  /**
   * The player's volumes. The first call sets them at once: the buses are born at full gain, and
   * gliding down from there let the very first sounds (the title tap, the music starting) play
   * loud whatever the settings said. Later changes (the sliders) still glide.
   */
  setVolumes(music: number, sfx: number, amb: number) {
    const t = this.now;
    const set = (p: AudioParam, v: number, tc: number) => {
      if (this.primed) { p.setTargetAtTime(v, t, tc); return; }
      p.cancelScheduledValues(0);
      p.value = v;
      p.setValueAtTime(v, t);
    };
    for (const [bus, v, tc] of [[this.music, music, 0.1], [this.sfx, sfx, 0.05], [this.amb, amb, 0.1]] as const) {
      set(bus.gain, v * v, tc);
      set(this.sendOf(bus).gain, v * v, tc);
    }
    this.primed = true;
  }

  /** the reverb send of a bus (follows its volume) */
  sendOf(bus: AudioNode): GainNode { return this.sends.get(bus) ?? this.reverbSend; }

  /** Soft exponential-decay stereo impulse response. */
  impulse(seconds: number, decay: number): AudioBuffer {
    const c = this.ctx;
    const len = Math.floor(c.sampleRate * seconds);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        lp += (Math.random() * 2 - 1 - lp) * (0.35 - t * 0.25); // darker tail
        d[i] = lp * Math.pow(1 - t, decay) * (i < 200 ? i / 200 : 1);
      }
    }
    return buf;
  }

  /** A stony hall: a few distinct echoes off the walls, then a long dark tail. */
  echo(): AudioBuffer {
    const c = this.ctx, len = Math.floor(c.sampleRate * 2.8);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        lp += (Math.random() * 2 - 1 - lp) * 0.22;
        d[i] = lp * Math.pow(1 - t, 3) * 0.55 * Math.min(1, i / 2400);
      }
      for (const [ms, a] of [[70, 0.55], [135, 0.4], [215, 0.28], [330, 0.18], [470, 0.11], [640, 0.06]]) {
        const k = Math.floor(((ms + ch * 11) / 1000) * c.sampleRate);
        for (let j = 0; j < 60; j++) d[k + j] += a * (1 - j / 60) * Math.sin(j * 0.9);
      }
    }
    return buf;
  }

  noise(): AudioBuffer {
    if (this.noiseBuf) return this.noiseBuf;
    const c = this.ctx, len = c.sampleRate * 4;
    const b = c.createBuffer(1, len, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return (this.noiseBuf = b);
  }

  /** brown-ish noise for water / wind beds */
  brown(): AudioBuffer {
    const c = this.ctx, len = c.sampleRate * 6;
    const b = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
      // crossfade loop seam
      const f = 2000;
      for (let i = 0; i < f; i++) { const t = i / f; d[i] = d[i] * t + d[len - f + i] * (1 - t); }
    }
    return b;
  }

  /** Output chain helper: gain → panner → bus (+ optional reverb send). */
  out(bus: AudioNode, gain: number, pan = 0, send = 0): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = gain;
    const p = this.ctx.createStereoPanner();
    p.pan.value = pan;
    g.connect(p).connect(bus);
    if (send > 0) {
      const s = this.ctx.createGain();
      s.gain.value = send;
      p.connect(s).connect(this.sendOf(bus));
    }
    return g;
  }
}
