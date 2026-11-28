import { sound } from '../audio/sound';
import { angleDiff, clamp, css, damp, mix, mulberry32, TAU, vnoise } from '../core/math';
import { t, type Key } from '../i18n';
import { Input } from '../input/input';
import { persist, type OwnedKoi, type SaveData } from '../save/save';
import type { Hud } from '../ui/hud';
import { KoiBody } from './koi/body';
import { makeGenome, randomCommonGenome, type KoiGenome } from './koi/genome';
import { KoiSprite, rasterizeKoi, type View } from './koi/render';
import { BASE_LEN, expToNext, sizeFactor } from './progression';
import { Environment, newEnv } from './world/environment';
import { Caustics, noiseTile, PondFloor } from './world/pond';
import { LilyPads, Surface } from './world/surface';

interface Fish { body: KoiBody; genome: KoiGenome; sprite: KoiSprite; depth: number }
interface Npc extends Fish { wander: number; pace: number; seed: number; fade: number; dying: boolean }

/** Target size of the short screen side in game pixels. */
const SHORT_SIDE_PX = 215;

export class Game {
  cv: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  view: View = { camX: 0, camY: 0, ppu: 1, w: 320, h: 180 };
  scale = 4;
  env: Environment;
  floor = new PondFloor();
  caustics = new Caustics();
  surface = new Surface();
  lilies = new LilyPads();
  clouds = noiseTile(128, 5, 3, [18, 44, 52], 0.5, 0.72);
  fogTex = noiseTile(128, 9, 2.5, [236, 242, 242], 0.3, 0.78);
  vignette = document.createElement('canvas');
  input: Input;
  player!: Fish;
  owned!: OwnedKoi;
  npcs: Npc[] = [];
  time = 0;
  cam = { x: 0, y: 0 };
  zoom = 1;
  playing = false;
  paused = false;
  private wakeT = 0;
  private saveT = 0;
  private envT = 0;
  private rng = mulberry32(Date.now() & 0xffffffff);
  private lastSeason = '';

  constructor(public save: SaveData, public hud: Hud) {
    this.cv = document.getElementById('game') as HTMLCanvasElement;
    this.ctx = this.cv.getContext('2d', { alpha: false })!;
    this.input = new Input(this.cv);
    this.env = new Environment(save.env ?? newEnv());
    this.env.onThunder = s => sound.amb?.thunder(s);
    this.env.onWeather = k => {
      if (!this.playing) return;
      const s = this.env.seasonBlend > 0.5 ? this.env.seasonNext : this.env.season;
      this.hud.toast(t(('season.' + s) as Key), t(('weather.' + k) as Key));
    };
    this.surface.onDrop = () => sound.amb?.drop(0.03);
    this.setActive(save.active);
    this.cam.x = this.player.body.x; this.cam.y = this.player.body.y;
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  setActive(uid: string) {
    const o = this.save.koi.find(k => k.uid === uid) ?? this.save.koi[0];
    this.owned = o;
    this.save.active = o.uid;
    const sf = sizeFactor(o.level);
    const prev = this.player?.body;
    const body = new KoiBody(prev?.x ?? this.save.pos.x, prev?.y ?? this.save.pos.y, prev?.heading ?? -Math.PI / 2, BASE_LEN * sf);
    this.player = { body, genome: makeGenome(o.variety, o.seed), sprite: new KoiSprite(), depth: 0.32 };
    this.zoom = 1 / sf;
    this.refreshHud();
    this.drawPortrait();
  }

  refreshHud() {
    const o = this.owned;
    this.hud.setKoi(o.variety, o.level, o.exp / expToNext(o.level));
  }

  /** Grants EXP to the active koi; handles level-ups (no cap). */
  gainExp(n: number) {
    const o = this.owned;
    o.exp += n;
    let up = false;
    while (o.exp >= expToNext(o.level)) { o.exp -= expToNext(o.level); o.level++; up = true; }
    if (up) this.player.body.setLength(BASE_LEN * sizeFactor(o.level));
    this.refreshHud();
  }

  resize() {
    const W = innerWidth, H = innerHeight;
    const pref = this.save.settings.pixel;
    this.scale = pref > 0 ? pref : Math.max(2, Math.round(Math.min(W, H) / SHORT_SIDE_PX));
    const w = Math.ceil(W / this.scale), h = Math.ceil(H / this.scale);
    this.cv.width = w; this.cv.height = h;
    this.cv.style.width = w * this.scale + 'px';
    this.cv.style.height = h * this.scale + 'px';
    this.view.w = w; this.view.h = h;
    this.ctx.imageSmoothingEnabled = false;
    // vignette
    const v = this.vignette;
    v.width = w; v.height = h;
    const vc = v.getContext('2d')!;
    const g = vc.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.6);
    g.addColorStop(0, 'rgba(10,30,36,0)');
    g.addColorStop(1, 'rgba(10,30,36,0.38)');
    vc.fillStyle = g; vc.fillRect(0, 0, w, h);
  }

  drawPortrait() {
    const c = this.hud.portrait.getContext('2d')!;
    c.clearRect(0, 0, 48, 48);
    const h = -Math.PI * 0.72;
    const b = new KoiBody(Math.cos(h) * 20, Math.sin(h) * 20, h, 44);
    for (let i = 0; i < 30; i++) b.update(1 / 60, 0, 0, 0, i / 60);
    const sp = new KoiSprite();
    rasterizeKoi(sp, b, this.player.genome, { camX: 0, camY: 0, ppu: 1, w: 48, h: 48 }, { water: [47, 115, 117], depthTint: 0, light: 1, time: 0 });
    if (sp.w) c.drawImage(sp.canvas, 0, 0, sp.w, sp.h, sp.ox, sp.oy, sp.w, sp.h);
  }

  // ---------------------------------------------------------------- update

  update(dt: number) {
    this.time += dt;
    this.input.update();
    this.env.update(dt);
    if (this.playing) this.save.playTime += dt;

    const p = this.player.body;
    const sf = sizeFactor(this.owned.level);
    let dx = this.input.x, dy = this.input.y;
    if (!this.playing) {
      // idle autopilot on the title screen: lazy figure-eights
      const a = this.time * 0.18;
      dx = Math.cos(a) * 0.5; dy = Math.sin(a * 2) * 0.5;
    }
    if (this.paused) { dx = 0; dy = 0; }
    const maxSpeed = 64 * sf * (this.input.boost ? 1.45 : 1);
    const prevTurn = p.turnVel;
    p.update(dt, dx, dy, maxSpeed, this.time);

    // wake + sounds
    this.wakeT -= dt;
    const spd = p.speed / maxSpeed;
    if (spd > 0.35 && this.wakeT <= 0) {
      this.wakeT = 0.42 - spd * 0.2;
      this.surface.ripple(p.x + Math.cos(p.heading) * p.length * 0.1, p.y + Math.sin(p.heading) * p.length * 0.1, p.length * (0.12 + spd * 0.12), 0.55 + spd * 0.3, 1.4);
    }
    if (this.playing && Math.abs(p.turnVel - prevTurn) > 0.12 && Math.abs(p.turnVel) > 2.2 && spd > 0.3) sound.swish(spd);
    if (this.playing && Math.random() < dt * 0.08) sound.bubble();

    this.updateNpcs(dt, sf);

    // camera: smooth follow with a little look-ahead
    const look = p.length * 0.9 * spd;
    this.cam.x = damp(this.cam.x, p.x + Math.cos(p.heading) * look, 2.6, dt);
    this.cam.y = damp(this.cam.y, p.y + Math.sin(p.heading) * look, 2.6, dt);
    this.zoom = damp(this.zoom, 1 / sf, 1.5, dt);

    // sound mood
    const w = this.env.weather;
    const seasonIdx = ['spring', 'summer', 'autumn', 'winter'].indexOf(this.env.seasonBlend > 0.5 ? this.env.seasonNext : this.env.season);
    if (sound.music) sound.music.mood = { night: 1 - this.env.daylight, rain: w.rain, storm: w.storm, season: seasonIdx };
    if (sound.amb) sound.amb.mood = { daylight: this.env.daylight, rain: w.rain, storm: w.storm, wind: w.cloud * 0.4 + w.leaves * 0.5, season: seasonIdx, snow: w.snow };
    sound.update(dt);

    // HUD env (throttled)
    this.envT -= dt;
    if (this.envT <= 0) {
      this.envT = 0.5;
      this.hud.updateEnv(this.env);
      const sName = this.env.seasonBlend > 0.5 ? this.env.seasonNext : this.env.season;
      if (this.lastSeason && sName !== this.lastSeason && this.playing) this.hud.toast(t(('weather.' + this.env.weatherKind) as Key), t(('season.' + sName) as Key));
      this.lastSeason = sName;
    }

    this.saveT -= dt;
    if (this.saveT <= 0 && this.playing) { this.saveT = 5; this.persist(); }
  }

  persist() {
    this.save.env = this.env.s;
    this.save.pos = { x: this.player.body.x, y: this.player.body.y };
    persist(this.save);
  }

  private updateNpcs(dt: number, sf: number) {
    const p = this.player.body;
    const v = this.view;
    const viewR = Math.hypot(v.w, v.h) / 2 / this.zoom;
    const want = 7 + Math.round((v.w * v.h) / 30000);
    // spawn just outside the view
    while (this.npcs.filter(n => !n.dying).length < want) {
      const a = this.rng() * TAU, d = viewR * (1.05 + this.rng() * 0.5);
      const x = p.x + Math.cos(a) * d, y = p.y + Math.sin(a) * d;
      const len = BASE_LEN * sf * (0.62 + this.rng() * 0.42);
      const body = new KoiBody(x, y, this.rng() * TAU, len);
      this.npcs.push({ body, genome: randomCommonGenome(this.rng), sprite: new KoiSprite(), depth: 0.2 + this.rng() * 0.6, wander: this.rng() * TAU, pace: 0.22 + this.rng() * 0.3, seed: this.rng() * 1000, fade: 0, dying: false });
    }
    for (const n of this.npcs) {
      const b = n.body;
      const dist = Math.hypot(b.x - p.x, b.y - p.y);
      if (dist > viewR * 2.2) n.dying = true;
      n.fade = clamp(n.fade + (n.dying ? -dt : dt) * 0.8, 0, 1);
      // smooth noise-driven wandering
      n.wander += (vnoise(this.time * 0.15, n.seed) - 0.5) * dt * 2.4;
      let tx = Math.cos(n.wander), ty = Math.sin(n.wander);
      // drift back toward the player area so the pond never feels empty
      if (dist > viewR * 1.3) { tx += (p.x - b.x) / dist * 0.8; ty += (p.y - b.y) / dist * 0.8; }
      // keep a polite distance from the player
      const pr = p.length * 1.3 + b.length;
      if (dist < pr) { tx += (b.x - p.x) / dist * 1.5; ty += (b.y - p.y) / dist * 1.5; }
      // separation
      for (const m of this.npcs) {
        if (m === n) continue;
        const ddx = b.x - m.body.x, ddy = b.y - m.body.y, dd = Math.hypot(ddx, ddy);
        if (dd < b.length * 1.1 && dd > 0) { tx += ddx / dd * 0.6; ty += ddy / dd * 0.6; }
      }
      const tl = Math.hypot(tx, ty) || 1;
      n.wander += angleDiff(n.wander, Math.atan2(ty, tx)) * dt * 0.8;
      const pace = n.pace * (0.75 + 0.5 * vnoise(this.time * 0.1, n.seed + 50));
      b.update(dt, (tx / tl) * pace, (ty / tl) * pace, 64 * sf, this.time);
    }
    this.npcs = this.npcs.filter(n => !(n.dying && n.fade <= 0));
  }

  // ---------------------------------------------------------------- render

  render(dt: number) {
    const ctx = this.ctx;
    const v = this.view;
    v.ppu = this.zoom;
    // pixel-snap the camera so the floor never shimmers
    v.camX = Math.round(this.cam.x * v.ppu) / v.ppu;
    v.camY = Math.round(this.cam.y * v.ppu) / v.ppu;
    const env = this.env, pal = env.palette, w = env.weather;

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    this.floor.draw(ctx, v, this.time);

    // water body over the floor
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = css(mix(pal.water, [255, 255, 255], 0.42));
    ctx.fillRect(0, 0, v.w, v.h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = css(pal.water, pal.waterAlpha * 0.55 + w.cloud * 0.05);
    ctx.fillRect(0, 0, v.w, v.h);

    this.caustics.draw(ctx, v, this.time, 0.042 * pal.caustic * env.daylight * (1 - w.cloud * 0.75) * (1 - w.fog * 0.6));

    // drifting cloud shadows
    const cs = 4;
    const T = 128 * cs;
    const cx = ((this.time * 3 - v.camX * v.ppu) % T + T) % T, cy = ((this.time * 1.2 - v.camY * v.ppu) % T + T) % T;
    ctx.globalAlpha = 0.06 + w.cloud * 0.2;
    for (let y = -T + cy; y < v.h; y += T) for (let x = -T + cx; x < v.w; x += T) ctx.drawImage(this.clouds, Math.round(x), Math.round(y), T, T);
    ctx.globalAlpha = 1;

    // koi: deep first
    const look = { water: pal.water, depthTint: 0, light: 1, time: this.time };
    const fishes: Fish[] = [...this.npcs, this.player].sort((a, b) => b.depth - a.depth);
    for (const f of fishes) {
      look.depthTint = 0.05 + f.depth * 0.45;
      rasterizeKoi(f.sprite, f.body, f.genome, v, look);
    }
    for (const f of fishes) {
      const s = f.sprite;
      if (!s.w) continue;
      const fade = 'fade' in f ? (f as Npc).fade : 1;
      const off = Math.max(1, Math.round(f.body.length * v.ppu * (0.05 + f.depth * 0.22)));
      ctx.globalAlpha = fade;
      ctx.drawImage(s.shadow, 0, 0, s.w, s.h, s.ox + off, s.oy + Math.round(off * 1.3), s.w, s.h);
    }
    for (const f of fishes) {
      const s = f.sprite;
      if (!s.w) continue;
      ctx.globalAlpha = 'fade' in f ? (f as Npc).fade : 1;
      ctx.drawImage(s.canvas, 0, 0, s.w, s.h, s.ox, s.oy, s.w, s.h);
    }
    ctx.globalAlpha = 1;

    this.surface.update(dt, v, env, this.time);
    this.surface.draw(ctx, v, env, this.time);

    const pb = this.player.body;
    const psx = (pb.x - v.camX) * v.ppu + v.w / 2, psy = (pb.y - v.camY) * v.ppu + v.h / 2;
    const mid = Math.floor(pb.px.length / 2);
    const msx = (pb.px[mid] - v.camX) * v.ppu + v.w / 2, msy = (pb.py[mid] - v.camY) * v.ppu + v.h / 2;
    const pr = pb.length * v.ppu * 0.3;
    this.lilies.draw(ctx, v, env, this.time, dt, [{ x: psx, y: psy, r: pr }, { x: msx, y: msy, r: pr }]);

    this.surface.drawAir(ctx);

    // fog banks
    if (w.fog > 0.02) {
      const ft = 128 * 3;
      const fx = ((this.time * 4 - v.camX * v.ppu * 1.1) % ft + ft) % ft, fy = ((this.time * 1.5 - v.camY * v.ppu * 1.1) % ft + ft) % ft;
      ctx.globalAlpha = w.fog * 0.75;
      for (let y = -ft + fy; y < v.h; y += ft) for (let x = -ft + fx; x < v.w; x += ft) ctx.drawImage(this.fogTex, Math.round(x), Math.round(y), ft, ft);
      ctx.globalAlpha = w.fog * 0.28;
      ctx.fillStyle = '#e8eeee';
      ctx.fillRect(0, 0, v.w, v.h);
      ctx.globalAlpha = 1;
    }

    // day / night / dusk tint
    const tn = env.tint;
    if (tn[0] < 254 || tn[1] < 254 || tn[2] < 254) {
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = css(tn);
      ctx.fillRect(0, 0, v.w, v.h);
      ctx.globalCompositeOperation = 'source-over';
    }
    this.surface.drawGlow(ctx, v, this.time);

    if (env.lightning > 0) {
      ctx.globalAlpha = env.lightning * env.lightning * 0.55;
      ctx.fillStyle = '#f4f8ff';
      ctx.fillRect(0, 0, v.w, v.h);
      ctx.globalAlpha = 1;
    }
    ctx.drawImage(this.vignette, 0, 0);
  }
}
