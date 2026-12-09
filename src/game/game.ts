import { sound } from '../audio/sound';
import { angleDiff, clamp, css, damp, hex, mix, mulberry32, smoothstep, TAU, vnoise, type RGB } from '../core/math';
import { t, type Key } from '../i18n';
import { Input } from '../input/input';
import { findKoi, persist, touchKoi, type OwnedKoi, type SaveData } from '../save/save';
import type { Hud } from '../ui/hud';
import { KoiBody } from './koi/body';
import { CAPTURE_EXP, CAPTURE_TIME, genomeOf, randomSpecies, RARITY_COLOR, rollRarity, SKITTISH, speciesById, type Species, breed, registerBred, catalogSizes, setOnCacheClear } from './koi/catalog';
import type { KoiGenome } from './koi/genome';
import { KoiSprite, rasterizeKoi, type View } from './koi/render';
import { bonusPool, defaultMods, EFFECT_BY_ID, effectCacheSize, effectPower, effectsOf, type ActiveHost, type Effect, type EffectCtx, type Mods } from './effects';
import { Particles } from './particles';
import { aspectFor, BASE_LEN, expToNext, MAX_LEVEL, sizeFactor, speedFactor, WILD_SIZE } from './progression';
import { Environment, newEnv, WEATHERS, type WeatherKind } from './world/environment';
import { biomeAt, coralCacheSize, jetAt, jetFlow, streamAt, waterLook, dominant, streamFlow, type BiomeId, type BiomeW } from './world/biomes';
import { Caustics, noiseTile, PondFloor } from './world/pond';
import { LilyPads, Surface } from './world/surface';
import { BiomeDecor } from './world/decor';
import { Sky } from './world/sky';
import { NightLife } from './world/nightlife';
import { Fauna, type FaunaCtx } from './world/fauna';
import { haptic, type Feel } from '../core/haptics';
import { diag } from '../core/diag';
import type { Stats } from '../save/save';

interface Fish { body: KoiBody; genome: KoiGenome; species: Species; sprite: KoiSprite; depth: number; baseDepth: number; kissT: number; wakeAcc?: number; crestAcc?: number }
interface Npc extends Fish {
  wander: number; pace: number; seed: number; fade: number; dying: boolean;
  progress: number; ticks: number; flee: number; calmT: number; captured: boolean;
  /** the capture ring's presence (0..1): it grows in and fades out instead of popping */
  ringA?: number;
  /** what it flees from (defaults to the player), and whether it is a moonlight spirit */
  fromX?: number; fromY?: number; spirit?: boolean;
  /** its rank of arrival: koi of odd and even rank are redrawn on alternate frames */
  seq: number;
}

export interface CaptureEvent { species: Species; isNew: boolean; stars: number; exp: number; levelsGained: number; level: number; born?: boolean }

export interface ActiveSlot { effect: Effect; power: number; cd: number }

/** Target size of the short screen side in game pixels. */
const SHORT_SIDE_PX = 215;
/** spare art pixels drawn around the screen, so sliding the canvas (sub-pixel scrolling) never shows an edge */
const MARGIN = 1;
const rarityRGB = RARITY_COLOR.map(hex);

export class Game implements ActiveHost {
  cv: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  view: View = { camX: 0, camY: 0, ppu: 1, w: 320, h: 180 };
  scale = 4;
  env: Environment;
  floor = new PondFloor();
  caustics = new Caustics();
  surface = new Surface();
  lilies = new LilyPads();
  decor = new BiomeDecor();
  sky = new Sky();
  nightlife = new NightLife();
  fauna = new Fauna();
  /** meditation depth (0..1): grows when the koi stays still, untouched, for a few seconds */
  med = 0;
  private stillT = 0;
  private breathT = 0;
  private causticT = 0;
  /** inside a carrier current */
  private inJet = false;
  onJet?: () => void;
  private medRun = 0;
  /**
   * How fast time runs for the other koi (1 = normal). Time abilities ease it down and back up:
   * a hard stop made every koi freeze mid-stroke, which looked exactly like the game hanging.
   */
  private timeK = 1;
  private shown = false;
  /** the pond fades in (behind the title's veil): only once its first frames run smoothly */
  showPond() {
    if (this.shown) return;
    this.shown = true;
    this.cv.classList.add('ready');
    diag.event('shown');
  }
  // the light veil over the currents: strength per 8-unit world cell, cached; redrawn as the view moves
  private veilCv = document.createElement('canvas');
  private veilCtx = this.veilCv.getContext('2d')!;
  private veilKey = '';
  private veilAny = false;
  private veilCache = new Map<number, number>();
  /** a gentle vibration, if the player wants them */
  buzz(f: Feel) { if (this.save.settings.haptics) haptic(f); }
  get stats(): Stats { return (this.save.stats ??= { dist: 0, caught: 0, born: 0, med: 0, medBest: 0, jets: 0, biomes: [], byBiome: {} }); }
  particles = new Particles();
  fogTex = noiseTile(128, 9, 2.5, [236, 242, 242], 0.3, 0.78);
  vignette = document.createElement('canvas');
  input: Input;
  player!: Fish;
  owned!: OwnedKoi;
  npcs: Npc[] = [];
  mods: Mods = defaultMods();
  actives: ActiveSlot[] = [];
  passives: { effect: Effect; power: number }[] = [];
  /** timed ability states */
  fx = { dashT: 0, dashMul: 1, slowT: 0, slowK: 1, lureT: 0, lureK: 0, calmT: 0, revealT: 0, surgeT: 0, gravT: 0, gravK: 0 };
  time = 0;
  cam = { x: 0, y: 0 };
  zoom = 1;
  playing = false;
  paused = false;
  onCapture?: (e: CaptureEvent) => void;
  onHint?: (k: Key) => void;
  private wakeT = 0;
  private saveT = 0;
  private envT = 0;
  private shimmerT = 0;
  private rng = mulberry32(Date.now() & 0xffffffff);
  private lastSeason = '';
  biome: BiomeId = 'garden';
  biomeW: BiomeW = biomeAt(0, 0, {} as BiomeW);
  /** floor weights under the player (streams don't take a share): drive the water look */
  floorW: BiomeW = biomeAt(0, 0, {} as BiomeW, true);
  private biomeT = 0;
  onBiome?: (b: BiomeId) => void;
  private flowT = 0;
  private mythicNear = 0;
  /** 2 = full, 1 = reduced, 0 = low (auto-tuned from frame cost) */
  quality = 2;

  constructor(public save: SaveData, public hud: Hud) {
    diag.state = () => {
      const v = this.view, p = this.player?.body;
      return {
        play: this.playing ? 1 : 0, paused: this.paused ? 1 : undefined, biome: this.biome, q: this.quality,
        view: `${v.w}x${v.h}`, zoom: Math.round(this.shownZoom * 100) / 100,
        lvl: this.owned?.level, speed: p ? Math.round(p.speed) : undefined, npcs: this.npcs.length, fx: this.particles.list.length,
        auto: this.autoplay ? 1 : undefined, timeK: this.timeK < 1 ? Math.round(this.timeK * 100) / 100 : undefined,
        med: this.med > 0.02 ? Math.round(this.med * 100) / 100 : undefined, tp: this.tp ? 1 : undefined,
        world: `${this.env.season}/${this.env.weatherKind}/${Math.round(this.env.daylight * 100) / 100}`,
      };
    };
    diag.root('game', this);
    diag.gauge('coralCache', coralCacheSize);
    diag.gauge('effectCache', effectCacheSize);
    for (const k of ['genomes', 'bred', 'species'] as const) diag.gauge(k, () => catalogSizes()[k]);
    diag.gauge('savedKoi', () => this.save.koi.length);
    setOnCacheClear(name => diag.load('cache', 'clear', { name }));
    this.cv = document.getElementById('game') as HTMLCanvasElement;
    this.ctx = this.cv.getContext('2d', { alpha: false })!;
    this.input = new Input(this.cv);
    this.env = new Environment(save.env ?? newEnv());
    for (const [id, [a, b]] of Object.entries(save.bred ?? {})) registerBred(id, a, b);
    // level-10 koi that learned an EXP boost (before v1.25, useless at max level) learn something else
    for (const o of save.koi) {
      if (!o.bonus || !EFFECT_BY_ID.get(o.bonus)?.xp) continue;
      const pool = bonusPool(speciesById(o.uid));
      o.bonus = pool.length ? pool[Math.floor(Math.random() * pool.length)].id : undefined;
      touchKoi(o);
    }
    this.env.onThunder = s => sound.amb?.thunder(s);
    this.env.onWeather = k => {
      if (!this.playing) return;
      const s = this.env.seasonBlend > 0.5 ? this.env.seasonNext : this.env.season;
      this.hud.toast(t(('season.' + s) as Key), t(('weather.' + k) as Key));
    };
    this.surface.onDrop = () => sound.amb?.drop(0.03);
    this.setActive(save.active);
    this.cam.x = this.player.body.x; this.cam.y = this.player.body.y;
    // resizing clears the canvas: redraw right away so no blank (black) frame is ever shown
    addEventListener('resize', () => { this.resize(); this.render(0); });
    this.resize();
  }

  get activeSpecies(): Species { return this.player.species; }

  setActive(uid: string) {
    const o = findKoi(this.save, uid) ?? this.save.koi[0];
    this.owned = o;
    this.save.active = o.uid;
    const species = speciesById(o.uid);
    const genome = genomeOf(species);
    const prev = this.player?.body;
    const body = new KoiBody(prev?.x ?? this.save.pos.x, prev?.y ?? this.save.pos.y, prev?.heading ?? -Math.PI / 2, this.playerLength(o.level, genome));
    body.aspect = aspectFor(sizeFactor(o.level));
    this.player = { body, genome, species, sprite: new KoiSprite('player'), depth: 0.32, baseDepth: 0.3, kissT: 3 };
    diag.event('koi', { r: species.rarity, lvl: o.level, len: Math.round(body.length), fx: [...effectsOf(species).map(e => e.id), ...(o.bonus ? [o.bonus] : [])] });
    this.zoom = 1 / sizeFactor(o.level);
    const bonus = o.bonus ? EFFECT_BY_ID.get(o.bonus) : undefined;
    const effects = bonus ? [...effectsOf(species), bonus] : effectsOf(species);
    this.actives = effects.filter(e => e.active).map(e => ({ effect: e, power: effectPower(species, e, o.stars), cd: 0 }));
    this.passives = effects.filter(e => e.passive).map(e => ({ effect: e, power: effectPower(species, e, o.stars) }));
    this.onActiveChange?.();
    this.refreshHud();
    this.drawPortrait();
  }

  onActiveChange?: () => void;

  // ---------------------------------------------------------------- auto play
  autoplay = false;
  private npcSeq = 0;
  private rasterFrame = 0;
  /** smoothed time between frames (s) */
  private frameDt = 1 / 60;
  private manualT = -99;
  private autoTarget: Npc | null = null;
  private autoWander = 0;
  private autoRetarget = 0;
  private pilotMax = 64;
  onAutoUse?: (i: number) => void;
  /** seconds without steering before the pilot takes over again */
  manualHold = 2.5;

  // ---------------------------------------------------------------- following the mouse (wallpaper)
  /** the koi swims to where the mouse points */
  follow = false;
  private followAt: { x: number; y: number; t: number } | null = null;

  /** the world point under a spot of the screen (CSS pixels) */
  screenToWorld(cx: number, cy: number) {
    // the canvas starts MARGIN art pixels off the top-left corner, slid by the camera's rounding
    const v = this.view, k = (window.devicePixelRatio || 1) / (this.dpp || 1);
    return {
      x: v.camX + (v.subX ?? 0) + (cx * k + MARGIN - v.w / 2) / v.ppu,
      y: v.camY + (v.subY ?? 0) + (cy * k + MARGIN - v.h / 2) / v.ppu,
    };
  }

  /** the mouse moved (or clicked) at a spot of the screen: the koi heads there; a click also stirs the water */
  pointAt(cx: number, cy: number, click = false) {
    if (!this.follow || !this.playing || this.paused || !this.input.enabled) return;
    const w = this.screenToWorld(cx, cy);
    this.followAt = { ...w, t: this.time };
    if (click) {
      this.surface.ripple(w.x, w.y, 6, 0.9, 1.6);
      sound.amb?.drop(0.05);
    }
  }

  /** steering toward the pointed spot, easing in so the koi arrives instead of circling it */
  private followStep(): [number, number] | null {
    const f = this.followAt;
    if (!f) return null;
    const p = this.player.body;
    const ex = f.x - p.x, ey = f.y - p.y, e = Math.hypot(ex, ey);
    // reached, or given up on (a spot right behind a big koi can take a wide turn to reach)
    if (!this.follow || this.paused || e < p.length * 0.35 + 3 || this.time - f.t > 12) { this.followAt = null; return null; }
    const pace = clamp(e / (p.length * 1.5 + 24), 0.3, 1);
    return [(ex / e) * pace, (ey / e) * pace];
  }

  /** Rarer koi are worth far more: the pilot happily swims past commons to reach them. */
  private static AUTO_WEIGHT = [1, 2.2, 5, 12, 35, 120, 500];

  /**
   * Auto play brain. Picks the most valuable koi around (rarity first, distance second), swims to
   * its side without rushing it (rare koi startle when rushed), matches its heading to befriend it,
   * explores when the pond is empty, and uses the koi's abilities when they help.
   */
  private autopilot(dt: number): [number, number] {
    const p = this.player.body;
    this.autoRetarget -= dt;
    const t = this.autoTarget;
    // stay faithful to a koi we've started befriending
    const committed = t && !t.dying && !t.captured && this.npcs.includes(t) && t.progress > 0.02 && t.flee <= 0;
    if (!committed && (!t || t.dying || t.captured || !this.npcs.includes(t) || this.autoRetarget <= 0)) {
      this.autoRetarget = 1.2;
      let best: Npc | null = null, bestScore = 0;
      for (const n of this.npcs) {
        if (n.dying || n.fade < 0.3) continue;
        const d = Math.hypot(n.body.x - p.x, n.body.y - p.y);
        const score = Game.AUTO_WEIGHT[n.species.rarity] / (1 + d / (p.length * 4)) * (n.flee > 0 ? 0.3 : 1) * (n === t ? 1.25 : 1);
        if (score > bestScore) { bestScore = score; best = n; }
      }
      this.autoTarget = best;
    }
    const n = this.autoTarget;
    this.autoAbilities(n);
    if (!n) {
      // explore: long lazy curves through the pond, drifting toward unexplored areas
      this.autoWander += (vnoise(this.time * 0.08, 7) - 0.5) * dt * 1.6;
      return [Math.cos(this.autoWander) * 0.75, Math.sin(this.autoWander) * 0.75];
    }
    const b = n.body, mid = Math.floor(BODY_MID);
    const h = b.heading;
    // anchor point: beside the koi, on the side we're already on, our head level with its middle
    // (a little behind it: still in the zone, and it rushes the koi less)
    const side = Math.sign((p.px[mid] - b.px[mid]) * -Math.sin(h) + (p.py[mid] - b.py[mid]) * Math.cos(h)) || 1;
    const off = (b.length * b.aspect + p.length * p.aspect) * 0.2 + 3;
    const back = Math.hypot(p.px[0] - p.px[mid], p.py[0] - p.py[mid]) * 0.75;
    const ax = b.px[mid] - Math.sin(h) * off * side - Math.cos(h) * back, ay = b.py[mid] + Math.cos(h) * off * side - Math.sin(h) * back;
    const ex = ax - p.px[mid], ey = ay - p.py[mid];
    const e = Math.hypot(ex, ey) || 1;
    const reach = ((p.length + b.length) * 0.55 + 6) * this.mods.reach;
    const gap = captureGap(p, b, this.mods.reach);
    const max = this.pilotMax || 64;
    // the koi's own velocity: we pursue where it's going, not where it was
    const kv = n.flee > 0 ? 0 : b.speed * this.timeK;
    let vx = Math.cos(h) * kv, vy = Math.sin(h) * kv;
    const skit = SKITTISH[n.species.rarity];
    if (gap < 0.9 && n.flee <= 0) {
      // alongside: match its speed and heading, gently correcting toward the anchor
      const k = Math.min(1.6, e / (reach * 0.5));
      vx += (ex / e) * kv * 0.6 * k; vy += (ey / e) * kv * 0.6 * k;
      let pace = Math.hypot(vx, vy) / max;
      pace = clamp(pace, 0.14 * this.timeK, 0.85);
      const l = Math.hypot(vx, vy) || 1;
      return [(vx / l) * pace, (vy / l) * pace];
    }
    // approaching: close in, slowing down near skittish koi so they don't bolt
    // (rare koi only bolt when rushed above ~0.95 - skit*0.3 of full speed)
    const closeK = e < reach * 1.6 ? 0.88 - skit * 0.35 : 1;
    vx += (ex / e) * max * closeK; vy += (ey / e) * max * closeK;
    const l = Math.hypot(vx, vy) || 1;
    const pace = Math.min(closeK, l / max);
    return [(vx / l) * pace, (vy / l) * pace];
  }

  /** Use active abilities when they make sense for the current situation. */
  private autoAbilities(n: Npc | null) {
    const p = this.player.body;
    const v = this.view;
    const onScreen = this.npcs.filter(m => !m.dying && Math.abs(m.body.x - v.camX) < v.w / 2 && Math.abs(m.body.y - v.camY) < v.h / 2).length;
    this.actives.forEach((a, i) => {
      if (a.cd > 0) return;
      const icon = a.effect.active!.icon, id = a.effect.id;
      const d = n ? Math.hypot(n.body.x - p.x, n.body.y - p.y) : 0;
      const ahead = n ? Math.cos(Math.atan2(n.body.y - p.y, n.body.x - p.x) - p.heading) > 0.8 : false;
      let use = false;
      if (icon === 'dash' || icon === 'blink') use = !!n && d > (p.length + n.body.length) * 3 && ahead && n.species.rarity <= 2;
      else if (icon === 'warp') use = !n || this.npcs.every(m => m.species.rarity < 2);
      else if (icon === 'lure') use = onScreen >= 2 || (id === 'gravity' && onScreen >= 1);
      else if (icon === 'summon' || icon === 'eye') use = true;
      else if (icon === 'calm') use = !!n && n.species.rarity >= 3;
      else if (icon === 'pulse') use = !!n && n.progress > 0.05;
      else if (icon === 'time') use = !!n && (n.flee > 0 || n.species.rarity >= 4);
      if (use && this.useActive(i)) this.onAutoUse?.(i);
    });
  }

  private effectCtx(): EffectCtx {
    return {
      night: 1 - this.env.daylight, rain: this.env.weather.rain,
      season: ['spring', 'summer', 'autumn', 'winter'].indexOf(this.env.seasonBlend > 0.5 ? this.env.seasonNext : this.env.season),
      still: this.player.body.speed < 4, surge: this.fx.surgeT > 0,
    };
  }

  /**
   * The luck two koi bring to their young: the luck passives of the koi you swim with (as for wild
   * koi), plus those of each parent (a koi swimming with you and laying counts once).
   */
  breedLuck(pair: string[]) {
    let luck = this.mods.luck;
    const ctx = this.effectCtx();
    for (const uid of new Set(pair)) {
      const o = findKoi(this.save, uid);
      if (!o || uid === this.save.active) continue;
      const s = speciesById(uid), m = defaultMods();
      const bonus = o.bonus ? EFFECT_BY_ID.get(o.bonus) : undefined;
      for (const e of bonus ? [...effectsOf(s), bonus] : effectsOf(s)) e.passive?.(m, effectPower(s, e, o.stars), ctx);
      luck += m.luck - 1;
    }
    return luck;
  }

  private computeMods() {
    const m = defaultMods();
    const ctx = this.effectCtx();
    for (const { effect, power } of this.passives) effect.passive!(m, power, ctx);
    if (this.fx.calmT > 0) m.calm = 1;
    if (this.fx.revealT > 0) m.sense = m.sense ? Math.min(m.sense, 2) : 2;
    m.calm = Math.min(1, m.calm);
    this.mods = m;
  }

  /** Trigger the i-th active ability (button / Space / gamepad). */
  useActive(i: number) {
    const a = this.actives[i];
    if (!a || a.cd > 0 || !this.playing || this.paused || this.tp) return false;
    diag.event('ability', { id: a.effect.id, auto: this.autoplay && this.time - this.manualT > 2.5 ? 1 : 0 });
    a.effect.active!.use(this, a.power);
    a.cd = a.effect.active!.cd;
    this.buzz('light');
    return true;
  }

  // ---------------------------------------------------------------- ActiveHost

  dash(mul: number, seconds: number) {
    this.fx.dashT = seconds; this.fx.dashMul = mul;
    const p = this.player.body;
    p.speed = Math.max(p.speed, 64 * sizeFactor(this.owned.level) * speedFactor(this.owned.level) * mul * 0.8);
    this.surface.ripple(p.x, p.y, p.length * 0.5, 1, 1);
    this.surface.bubble(p.x, p.y, 8 + Math.floor(Math.random() * 6), p.length * 0.3);
    sound.startle();
  }

  blink(lengths: number) {
    const p = this.player.body;
    const d = p.length * lengths;
    this.startTeleport(p.x + Math.cos(p.heading) * d, p.y + Math.sin(p.heading) * d, false);
  }

  warp(distance: number) {
    const p = this.player.body;
    const a = p.heading + (Math.random() - 0.5) * 1.2;
    const k = sizeFactor(this.owned.level);
    this.startTeleport(p.x + Math.cos(a) * distance * k, p.y + Math.sin(a) * distance * k, true);
  }

  // ---------------------------------------------------------------- teleport sequence
  /**
   * Teleports play in three quick beats: the koi dissolves pixel by pixel (tail first), the camera
   * rushes toward the destination with speed streaks, then the koi reassembles pixel by pixel
   * (head first). Far warps skip the middle of the journey under a water veil.
   */
  private tp: { ph: 0 | 1 | 2; t: number; fx: number; fy: number; tx: number; ty: number; ang: number; dur: number; seg: number; far: boolean; last: number; jumped: boolean; pcx: number; pcy: number; spd: number; wait: number } | null = null;
  private tpCv = document.createElement('canvas');
  private tpImg: ImageData | null = null;
  private static TP_OUT = 0.17;
  private static TP_IN = 0.2;
  get teleporting() { return !!this.tp; }
  /** heavy frames that say nothing of the device: a teleport, or the floor still being built */
  get building() { return !!this.tp || this.floor.missing > 0; }

  private startTeleport(nx: number, ny: number, far: boolean) {
    diag.event('teleport', { far: far ? 1 : 0, d: Math.round(Math.hypot(nx - this.player.body.x, ny - this.player.body.y)) });
    const p = this.player.body;
    const dist = Math.hypot(nx - p.x, ny - p.y);
    this.tp = {
      ph: 0, t: 0, fx: 0, fy: 0, tx: nx, ty: ny, ang: Math.atan2(ny - p.y, nx - p.x),
      dur: far ? 0.62 : 0.28, seg: far ? Math.min(dist / 2, p.length * 7) : dist / 2, far, last: 0, jumped: false, pcx: 0, pcy: 0, spd: 0, wait: 0,
    };
    // build the destination (and the stretch the camera brakes through) while the koi is still here
    const seg = this.tp.seg, ang = this.tp.ang;
    this.floor.preload([{ x: nx, y: ny }, { x: nx - Math.cos(ang) * seg, y: ny - Math.sin(ang) * seg }], this.view);
    this.surface.ripple(p.x, p.y, p.length * 0.5, 1, 1);
    sound.chime(true);
    this.buzz('medium');
  }

  private updateTeleport(dt: number) {
    const tp = this.tp!, p = this.player.body;
    const ux = Math.cos(tp.ang), uy = Math.sin(tp.ang);
    if (tp.ph === 0) {
      // the koi only leaves once its destination is fully built: near the end of the dissolve,
      // time slows right down until the floor is ready (with a safety cap)
      const ready = this.floor.preloaded();
      if (!ready) tp.wait += dt;
      const slow = !ready && tp.wait < 2.5 && tp.t > Game.TP_OUT * 0.55;
      tp.t += dt * (slow ? 0.08 : 1);
      if (tp.t < Game.TP_OUT || (!ready && tp.wait < 2.5)) return;

      // dissolved: the koi now travels as light, the camera rushes after it
      tp.ph = 1; tp.t = 0;
      tp.fx = this.cam.x; tp.fy = this.cam.y; tp.pcx = this.cam.x; tp.pcy = this.cam.y;
      sound.swish(1);
      return;
    }
    tp.t += dt;
    if (tp.ph === 1) {
      const u = clamp(tp.t / tp.dur, 0, 1);
      let cx: number, cy: number;
      if (u < 0.5) {
        const e = Math.pow(u / 0.5, 2.4); // accelerate hard
        cx = tp.fx + ux * tp.seg * e; cy = tp.fy + uy * tp.seg * e;
      } else {
        if (!tp.jumped) {
          tp.jumped = true;
          if (tp.far) for (const n of this.npcs) { n.dying = true; n.fade = 0; }
          p.place(tp.tx, tp.ty);
        }
        const e = 1 - Math.pow(1 - (u - 0.5) / 0.5, 2.4); // and brake into the new zone
        cx = tp.tx - ux * tp.seg * (1 - e); cy = tp.ty - uy * tp.seg * (1 - e);
      }
      this.cam.x = cx; this.cam.y = cy;
      const moved = Math.hypot(cx - tp.pcx, cy - tp.pcy);
      if (moved < tp.seg) tp.spd = moved / Math.max(dt, 1e-3); // ignore the skipped middle
      tp.pcx = cx; tp.pcy = cy;
      // speed streaks across the view and a bright comet where the koi travels
      const v = this.view;
      const vw = v.w / v.ppu, vh = v.h / v.ppu;
      const n = Math.round(dt * (90 + Math.min(260, tp.spd * 0.25)));
      for (let i = 0; i < n; i++) {
        const sx = cx + (Math.random() - 0.5) * vw * 1.1, sy = cy + (Math.random() - 0.5) * vh * 1.1;
        const sp = Math.min(900, 120 + tp.spd * 0.35) * (0.6 + Math.random() * 0.6);
        this.particles.add(sx, sy, ux * sp, uy * sp, 0.25 + Math.random() * 0.2, Math.random() < 0.5 ? [235, 250, 255] : [190, 235, 245], 3);
      }
      const col = rarityRGB[this.player.species.rarity];
      for (let i = 0; i < 6; i++) {
        this.particles.add(cx + (Math.random() - 0.5) * p.length * 0.3, cy + (Math.random() - 0.5) * p.length * 0.3,
          -ux * (30 + Math.random() * 60) + (Math.random() - 0.5) * 30, -uy * (30 + Math.random() * 60) + (Math.random() - 0.5) * 30,
          0.3 + Math.random() * 0.25, mix(col, [255, 255, 255], 0.6), 1);
      }
      if (u < 1) return;
      // arrive: reassemble
      tp.ph = 2; tp.t = 0; tp.last = 0;
      this.floor.preload([], this.view); // arrived: back to ordinary chunks
      this.buzz('light');
      this.cam.x = tp.tx; this.cam.y = tp.ty;
      const mid = Math.floor(BODY_MID);
      for (let i = 0; i < 36; i++) {
        const back = p.length * (0.6 + Math.random() * 1.6);
        this.particles.add(p.px[mid] - ux * back + (Math.random() - 0.5) * p.length * 0.6, p.py[mid] - uy * back + (Math.random() - 0.5) * p.length * 0.6,
          ux * 80, uy * 80, 0.22 + Math.random() * 0.1, [235, 250, 255], 2, () => [p.px[mid], p.py[mid]]);
      }
      for (let i = 0; i < 3; i++) setTimeout(() => this.surface.ripple(p.x, p.y, p.length * (0.5 + i * 0.45), 1, 1.4), i * 120);
      sound.chime(false);
      return;
    }
    if (tp.t >= Game.TP_IN) this.tp = null;
  }

  /** Draws the player's sprite dissolving (phase 0) or reassembling (phase 2), pixel by pixel. */
  private drawTeleportKoi(ctx: CanvasRenderingContext2D, v: View) {
    const tp = this.tp!;
    if (tp.ph === 1) return;
    const s = this.player.sprite, w = s.w, h = s.h;
    if (!w || !h) return;
    const src = s.pixels;
    if (!src) return;
    const d = src.data, stride = src.width;
    const prog = clamp(tp.t / (tp.ph === 0 ? Game.TP_OUT : Game.TP_IN), 0, 1);
    const last = tp.last; tp.last = prog;
    const ux = Math.cos(tp.ang), uy = Math.sin(tp.ang);
    const cx = w / 2, cy = h / 2, half = Math.max(w, h) / 2;
    if (!this.tpImg || this.tpImg.width !== w || this.tpImg.height !== h) this.tpImg = ctx.createImageData(w, h);
    const out = this.tpImg, o = out.data;
    o.fill(0);
    const EDGE = 0.2;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = (j * stride + i) * 4, q = (j * w + i) * 4;
      if (!d[k + 3]) continue;
      let r = Math.imul(i + 1, 374761393) + Math.imul(j + 1, 668265263);
      r = Math.imul(r ^ (r >>> 13), 1274126177); r = ((r ^ (r >>> 16)) >>> 0) / 4294967296;
      const along = ((i - cx) * ux + (j - cy) * uy) / half; // -1 tail ... +1 head
      const hv = clamp(0.62 * r + 0.38 * (along * 0.5 + 0.5), 0, 1);
      let edge: number;
      if (tp.ph === 0) {
        if (hv < prog) {
          // just dissolved: fly off toward the destination
          if (hv >= last && Math.random() < 0.7) {
            const wx = (s.ox + i + 0.5 - v.w / 2) / v.ppu + v.camX, wy = (s.oy + j + 0.5 - v.h / 2) / v.ppu + v.camY;
            const sp = 40 + Math.random() * 160;
            this.particles.add(wx, wy, ux * sp + (Math.random() - 0.5) * 50, uy * sp + (Math.random() - 0.5) * 50, 0.3 + Math.random() * 0.35,
              [Math.min(255, d[k] + 70), Math.min(255, d[k + 1] + 70), Math.min(255, d[k + 2] + 70)], 0);
          }
          continue;
        }
        edge = (hv - prog) / EDGE;
      } else {
        if (1 - hv > prog) continue;
        edge = (prog - (1 - hv)) / EDGE;
      }
      const wf = edge < 1 ? (1 - edge) * 0.85 : 0; // pixels near the front glow white
      o[q] = d[k] + (255 - d[k]) * wf; o[q + 1] = d[k + 1] + (255 - d[k + 1]) * wf; o[q + 2] = d[k + 2] + (255 - d[k + 2]) * wf; o[q + 3] = d[k + 3];
    }
    const c = this.tpCv;
    if (c.width < w || c.height < h) { c.width = Math.max(c.width, w); c.height = Math.max(c.height, h); }
    const cc = c.getContext('2d')!;
    cc.clearRect(0, 0, w, h);
    cc.putImageData(out, 0, 0);
    ctx.drawImage(c, 0, 0, w, h, s.ox, s.oy, w, h);
  }

  slowWorld(factor: number, seconds: number) {
    this.fx.slowT = seconds; this.fx.slowK = factor;
    diag.event('timeHeld', { f: factor, s: Math.round(seconds * 10) / 10 });
    const p = this.player.body;
    for (let i = 0; i < 3; i++) setTimeout(() => this.surface.ripple(p.x, p.y, p.length * (2.4 - i * 0.6), 1, 2.2), i * 200);
    sound.chime(false);
  }

  lure(seconds: number, strength: number) {
    this.fx.lureT = seconds; this.fx.lureK = strength;
    const p = this.player.body;
    for (let i = 0; i < 3; i++) setTimeout(() => this.surface.ripple(p.x, p.y, p.length * (0.8 + i * 0.8), 1, 2), i * 220);
    sound.tap(0);
  }

  /** Gravity Well: every koi around is physically drawn toward you and calmed. */
  gravity(seconds: number, strength: number) {
    this.fx.gravT = seconds; this.fx.gravK = strength;
    this.fx.calmT = Math.max(this.fx.calmT, seconds + 2);
    for (const n of this.npcs) n.flee = 0;
    const p = this.player.body;
    for (let i = 0; i < 4; i++) setTimeout(() => this.surface.ripple(p.x, p.y, p.length * (3 - i * 0.6), 1, 1.4), i * 180);
    sound.chime(false);
  }

  calmAll(seconds: number) { this.fx.calmT = seconds; for (const n of this.npcs) n.flee = 0; sound.chime(true); }

  reveal(seconds: number) {
    this.fx.revealT = seconds;
    const p = this.player.body;
    this.surface.ripple(p.x, p.y, p.length * 3, 1, 2.2);
    sound.chime(true);
  }

  pulseCapture(amount: number) {
    const p = this.player.body;
    this.surface.ripple(p.x, p.y, p.length * 1.6, 1, 1.4);
    for (const n of this.npcs) {
      if (n.dying) continue;
      const d = Math.hypot(n.body.x - p.x, n.body.y - p.y);
      if (d < (p.length + n.body.length) * 1.3 * this.mods.reach) { n.progress += amount; n.calmT = 4; }
    }
    sound.tap(4);
  }

  summon(minRarity: number, luck: number) {
    const p = this.player.body;
    let r = rollRarity(this.rng, this.mods.luck * luck);
    if (r < minRarity) r = minRarity as typeof r;
    const a = p.heading + (Math.PI / 2) * (Math.random() < 0.5 ? 1 : -1);
    const n = this.spawnNpc(p, 0, sizeFactor(this.owned.level), r);
    n.body.place(p.x + Math.cos(a) * p.length * 1.4, p.y + Math.sin(a) * p.length * 1.4);
    n.body.heading = n.wander = p.heading;
    n.fade = 0.2;
    n.calmT = 6;
    this.particles.burst(n.body.x, n.body.y, 24, p.length, [255, 245, 220], 1);
    sound.chime(true);
  }

  setWeather() {
    const kinds = (Object.keys(WEATHERS) as WeatherKind[]).filter(k => k !== this.env.weatherKind);
    this.env.forceWeather(kinds[Math.floor(Math.random() * kinds.length)]);
    sound.chime(true);
  }

  private playerLength(level: number, g: KoiGenome) { return BASE_LEN * sizeFactor(level) * (g.scale ?? 1); }

  refreshHud() {
    const o = this.owned;
    this.hud.setKoi(this.player.species, o.level, o.level >= MAX_LEVEL ? 1 : o.exp / expToNext(o.level), o.stars);
  }

  /** Grants EXP to the active koi; handles level-ups (no cap). Returns levels gained. */
  gainExp(n: number): number {
    const o = this.owned;
    o.exp += n;
    touchKoi(o);
    let up = 0;
    while (o.level < MAX_LEVEL && o.exp >= expToNext(o.level)) { o.exp -= expToNext(o.level); o.level++; up++; }
    if (o.level >= MAX_LEVEL) { o.exp = 0; if (!o.bonus) this.grantMaxBonus(o); }
    if (up) {
      this.player.body.setLength(this.playerLength(o.level, this.player.genome));
      this.player.body.aspect = aspectFor(sizeFactor(o.level));
      const p = this.player.body;
      this.particles.burst(p.px[6], p.py[6], 26, p.length * 2.2, [255, 236, 170], 1);
      for (let i = 0; i < 3; i++) setTimeout(() => this.surface.ripple(p.x, p.y, p.length * (0.6 + i * 0.35), 1, 1.8), i * 180);
      sound.levelUp();
      diag.event('levelUp', { lvl: o.level });
    }
    this.refreshHud();
    return up;
  }

  onMaxBonus?: (effect: Effect) => void;

  /** Level 10: the koi learns one extra random effect (kept forever in the save). */
  grantMaxBonus(o: OwnedKoi) {
    const s = this.player.species.id === o.uid ? this.player.species : null;
    const species = s ?? this.player.species;
    const pool = bonusPool(species);
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (!pick) return;
    o.bonus = pick.id;
    touchKoi(o);
    if (o === this.owned) {
      // rebuild the ability bar / passives without moving the koi
      const cds = new Map(this.actives.map(a => [a.effect.id, a.cd]));
      const effects = [...effectsOf(species), pick];
      this.actives = effects.filter(e => e.active).map(e => ({ effect: e, power: effectPower(species, e, o.stars), cd: cds.get(e.id) ?? 0 }));
      this.passives = effects.filter(e => e.passive).map(e => ({ effect: e, power: effectPower(species, e, o.stars) }));
      this.onActiveChange?.();
    }
    this.onMaxBonus?.(pick);
  }

  /** CSS pixels per art pixel at level 1 (the game's reference pixel size). */
  private baseCss = 4;
  get artPx() { return this.baseCss; }
  /** device pixels per art pixel currently used (shrinks as the camera zooms out). */
  private dpp = 0;
  /** effective zoom actually displayed (dpp-quantised), 1 at level 1 */
  shownZoom = 1;

  private sized = '';
  resize() {
    const W = innerWidth, H = innerHeight;
    // nothing changed (settings applied again, say): keep the canvas, as resizing it clears it to black
    const key = `${W}x${H}@${window.devicePixelRatio || 1}`;
    if (key === this.sized) return;
    this.sized = key;
    // pixel size is always automatic (the manual setting was removed). It never depends on the
    // quality: a lower quality used to mean bigger pixels, i.e. less of the pond in view (a sudden
    // zoom on the koi after a teleport's heavy frames); the frame rate is held lower instead (main.ts)
    this.baseCss = Math.max(2, Math.round(Math.min(W, H) / SHORT_SIDE_PX));
    this.scale = this.baseCss;
    this.dpp = 0;
    this.applyCanvas();
  }

  /**
   * The world is always drawn at the same pixel density (1 art pixel = 1 world unit, like at
   * level 1). Zooming out does not shrink the art: the canvas grows and each art pixel covers fewer
   * device pixels, so a bigger koi simply gets more pixels. Pixels stay whole device pixels.
   */
  private applyCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const dpp = Math.max(1, Math.round(this.baseCss * dpr * this.zoom));
    if (dpp === this.dpp) return;
    this.dpp = dpp;
    this.shownZoom = dpp / (this.baseCss * dpr);
    const W = innerWidth, H = innerHeight;
    // one spare art pixel on every side, for the slide (see `slide`)
    const w = Math.ceil((W * dpr) / dpp) + 2 * MARGIN, h = Math.ceil((H * dpr) / dpp) + 2 * MARGIN;
    this.cv.width = w; this.cv.height = h;
    this.cv.style.width = (w * dpp) / dpr + 'px';
    this.cv.style.height = (h * dpp) / dpr + 'px';
    this.cv.style.left = this.cv.style.top = (-MARGIN * dpp) / dpr + 'px';
    this.view.w = w; this.view.h = h;
    this.ctx.imageSmoothingEnabled = false;
    const v = this.vignette;
    v.width = w; v.height = h;
    const vc = v.getContext('2d')!;
    const g = vc.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.6);
    g.addColorStop(0, 'rgba(10,30,36,0)');
    g.addColorStop(1, 'rgba(10,30,36,0.38)');
    vc.fillStyle = g; vc.fillRect(0, 0, w, h);
  }

  private slid = '';
  /**
   * The pond is drawn from the camera's place rounded to whole art pixels, then the canvas is slid on
   * screen by what the rounding took off, to the nearest device pixel: the picture keeps its big
   * pixels but scrolls smoothly instead of a whole art pixel at a time.
   */
  private slide() {
    const v = this.view, dpr = window.devicePixelRatio || 1;
    const x = Math.round(-(v.subX ?? 0) * v.ppu * this.dpp) / dpr, y = Math.round(-(v.subY ?? 0) * v.ppu * this.dpp) / dpr;
    const t = `translate(${x}px, ${y}px)`;
    if (t !== this.slid) { this.slid = t; this.cv.style.transform = t; }
  }

  drawPortrait() {
    renderPortrait(this.hud.portrait, this.player.genome);
  }

  // ---------------------------------------------------------------- update

  update(dt: number) {
    this.time += dt;
    this.input.update();
    this.env.update(dt);
    diag.lap('env');
    if (this.playing) this.save.playTime += dt;

    const p = this.player.body;
    const sf = sizeFactor(this.owned.level);
    let dx = this.input.x, dy = this.input.y;
    // auto play: the pilot swims whenever the player isn't steering; touching the controls takes over
    if (Math.hypot(dx, dy) > 0.12) this.manualT = this.time;
    const toward = this.playing && Math.hypot(dx, dy) <= 0.12 ? this.followStep() : null;
    if (toward) { dx = toward[0]; dy = toward[1]; this.manualT = this.time; }
    if (this.autoplay && this.playing && !this.paused && this.time - this.manualT > this.manualHold) {
      const d = this.autopilot(dt);
      dx = d[0]; dy = d[1];
    }
    if (!this.playing) {
      const a = this.time * 0.18; // idle autopilot on the title screen
      dx = Math.cos(a) * 0.5; dy = Math.sin(a * 2) * 0.5;
    }
    if (this.paused) { dx = 0; dy = 0; }
    this.computeMods();
    const fx = this.fx;
    for (const k of ['dashT', 'slowT', 'lureT', 'calmT', 'revealT', 'surgeT', 'gravT'] as const) fx[k] = Math.max(0, fx[k] - dt);
    for (const a of this.actives) a.cd = Math.max(0, a.cd - dt);
    const dashing = fx.dashT > 0;
    if (dashing && Math.hypot(dx, dy) < 0.3) { dx = Math.cos(p.heading); dy = Math.sin(p.heading); }
    const lvSpeed = speedFactor(this.owned.level);
    const maxSpeed = 64 * sf * lvSpeed * this.mods.speed * (this.input.boost ? 1.45 : 1) * (dashing ? fx.dashMul : 1);
    if (this.tp) { dx = 0; dy = 0; p.speed *= 0.85; }
    const prevTurn = p.turnVel;
    this.pilotMax = maxSpeed / (this.input.boost ? 1.45 : 1) / (dashing ? fx.dashMul : 1);
    p.update(dt, dx, dy, maxSpeed, this.time, this.mods.turn, this.mods.glide);
    if (dashing && Math.random() < dt * 30) this.particles.add(p.rx[16], p.ry[16], 0, 0, 0.5, [220, 250, 255], 0);

    // biome tracking and stream current
    this.biomeT -= dt;
    if (this.biomeT <= 0) {
      this.biomeT = 0.3;
      biomeAt(p.x, p.y, this.biomeW);
      biomeAt(p.x, p.y, this.floorW, true);
      const d = dominant(this.biomeW);
      if (d !== this.biome && this.biomeW[d] > 0.6) {
        this.biome = d;
        diag.event('biome', { b: d });
        if (this.playing) { this.onBiome?.(d); if (!this.stats.biomes.includes(d)) this.stats.biomes.push(d); }
      }
    }
    this.applyCurrent(p, this.biomeW.stream, dt, sf);
    this.streamFx(dt, sf);
    this.applyJet(p, dt);
    this.jetFx(dt);
    this.meditation(dt, dx, dy);
    if (this.playing && !this.paused) {
      this.stats.dist += Math.abs(p.speed) * dt;
      if (this.med > 0.5) { this.stats.med += dt; this.medRun += dt; this.stats.medBest = Math.max(this.stats.medBest, this.medRun); } else this.medRun = 0;
    }
    this.hatch();

    this.swimDepth(this.player, dt, 0.5);
    this.emitWake(this.player, dt, p.speed / maxSpeed);
    this.wakeT -= dt;
    const spd = p.speed / maxSpeed;
    if (spd > 0.35 && this.wakeT <= 0) {
      this.wakeT = 0.42 - spd * 0.2;
      this.surface.ripple(p.x + Math.cos(p.heading) * p.length * 0.1, p.y + Math.sin(p.heading) * p.length * 0.1, p.length * (0.12 + spd * 0.12), 0.55 + spd * 0.3, 1.4);
    }
    if (this.playing && Math.abs(p.turnVel - prevTurn) > 0.12 && Math.abs(p.turnVel) > 2.2 && spd > 0.3) sound.swish(spd);
    if (this.playing && Math.random() < dt * 0.08) sound.bubble();

    diag.lap('player');
    const tkWant = this.fx.slowT > 0 ? this.fx.slowK : 1;
    this.timeK = damp(this.timeK, tkWant, tkWant < this.timeK ? 5 : 2, dt);
    if (Math.abs(this.timeK - tkWant) < 0.002) this.timeK = tkWant;
    this.updateNpcs(dt * this.timeK, dt, sf, p.speed / (64 * sf * lvSpeed * this.mods.speed));
    diag.lap('npcs');
    this.emitRarityFx(this.player, dt);
    this.particles.update(dt);

    const look = p.length * 0.9 * spd;
    if (this.tp) this.updateTeleport(dt);
    else {
      this.cam.x = damp(this.cam.x, p.x + Math.cos(p.heading) * look, 2.6, dt);
      this.cam.y = damp(this.cam.y, p.y + Math.sin(p.heading) * look, 2.6, dt);
    }
    this.zoom = damp(this.zoom, 1 / sf, 1.5, dt);

    const w = this.env.weather;
    const seasonIdx = ['spring', 'summer', 'autumn', 'winter'].indexOf(this.env.seasonBlend > 0.5 ? this.env.seasonNext : this.env.season);
    if (sound.music) sound.music.mood = { night: 1 - this.env.daylight, rain: w.rain, storm: w.storm, season: seasonIdx, mythic: this.mythicNear };
    if (sound.amb) sound.amb.mood = { daylight: this.env.daylight, rain: w.rain, storm: w.storm, wind: w.cloud * 0.4 + w.leaves * 0.5, season: seasonIdx, snow: w.snow, stream: this.biomeW.stream, beach: this.floorW.beach, deep: this.floorW.deep, cave: this.biomeW.crystal, dayT: this.env.dayT };
    sound.update(dt);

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

  /**
   * Koi drift slowly up and down; sometimes one rises to kiss the surface,
   * leaving a ring and a soft "plip".
   */
  private swimDepth(f: Fish, dt: number, seed: number) {
    const b = f.body;
    f.kissT -= dt;
    const rising = f.kissT < 1.4 && f.kissT > 0;
    const wander = (vnoise(this.time * 0.06, seed + 9) - 0.5) * 0.3;
    const target = rising ? 0.03 : Math.max(0.08, Math.min(0.85, f.baseDepth + wander));
    f.depth = damp(f.depth, target, rising ? 2.2 : 0.5, dt);
    // rising towards the surface: a few bubbles escape from its mouth
    if (rising && f.depth < 0.3 && Math.random() < dt * (f === this.player ? 5 : 2)) {
      this.surface.bubble(b.x + Math.cos(b.heading) * b.length * 0.08, b.y + Math.sin(b.heading) * b.length * 0.08, 1 + Math.floor(Math.random() * 2), b.length * 0.06);
    }
    if (f.kissT <= 0) {
      if (f.depth < 0.12) {
        this.surface.bubble(b.x + Math.cos(b.heading) * b.length * 0.08, b.y + Math.sin(b.heading) * b.length * 0.08, 3 + Math.floor(Math.random() * 4), b.length * 0.1);
        this.surface.ripple(b.x + Math.cos(b.heading) * b.length * 0.06, b.y + Math.sin(b.heading) * b.length * 0.06, b.length * 0.35, 0.9, 1.6);
        if (this.playing && (f === this.player || Math.random() < 0.5)) sound.amb?.drop(0.04);
      }
      f.kissT = 6 + Math.random() * 14;
    }
  }

  /** Continuous V wake from the koi's head; spacing follows distance travelled, strength follows speed and depth. */
  private emitWake(f: Fish, dt: number, speedNorm: number, fade = 1) {
    const b = f.body;
    const s = Math.min(1.4, Math.max(0, speedNorm));
    if (s < 0.08) { f.wakeAcc = 0; return; }
    f.wakeAcc = (f.wakeAcc ?? 0) + b.speed * dt;
    // one pair of dots every ~1.5 screen pixels travelled, whatever the zoom
    const step = 1.5;
    const strength = Math.min(1, s * 1.2) * (1 - f.depth * 0.75) * fade;
    let guard = 0;
    while (f.wakeAcc >= step && guard++ < 10) {
      f.wakeAcc -= step;
      // starts on both sides of the head (just behind the eyes), never in front of the koi
      const hx = b.rx[2], hy = b.ry[2];
      this.surface.wake(hx, hy, b.heading, s, b.length, strength);
    }
    // transverse crests every half body length, and foam churned by the tail
    f.crestAcc = (f.crestAcc ?? 0) + b.speed * dt;
    if (f.crestAcc > b.length * 0.5) { f.crestAcc = 0; this.surface.crest(b.rx[13], b.ry[13], b.heading, s, b.length, strength); }
    const tail = b.rx.length - 1;
    if (Math.random() < dt * 35 * s * s) this.surface.churn(b.rx[tail], b.ry[tail], b.heading, s, b.length, strength * 0.8);
  }

  /** Carrier currents sweep koi along, fast (steer sideways to leave one). */
  private applyJet(b: KoiBody, dt: number) {
    const w = jetAt(b.x, b.y);
    if (b === this.player.body) {
      const inside = w > 0.5;
      if (inside && !this.inJet && this.playing) { diag.event('jet'); this.onJet?.(); this.stats.jets++; this.buzz('medium'); }
      this.inJet = inside;
    }
    if (w < 0.02) return;
    const [fx, fy] = jetFlow(b.x, b.y);
    const k = w * 150 * dt;
    b.place(b.x + fx * k, b.y + fy * k);
  }

  /** long bright streaks racing along the carrier currents */
  private jetFx(dt: number) {
    const v = this.view, W = v.w / v.ppu, H = v.h / v.ppu;
    if (jetAt(v.camX, v.camY) < 0.01 && jetAt(v.camX + W / 2, v.camY) < 0.01 && jetAt(v.camX - W / 2, v.camY) < 0.01 && jetAt(v.camX, v.camY + H / 2) < 0.01 && jetAt(v.camX, v.camY - H / 2) < 0.01) return;
    const n = Math.round(dt * (this.quality === 0 ? 40 : 90) + Math.random());
    for (let i = 0; i < n; i++) {
      const x = v.camX + (Math.random() - 0.5) * W * 1.1, y = v.camY + (Math.random() - 0.5) * H * 1.1;
      const w = jetAt(x, y);
      if (w < 0.25) continue;
      const [fx, fy] = jetFlow(x, y), sp = w * (150 + Math.random() * 60);
      if (Math.random() < 0.75) this.particles.add(x, y, fx * sp, fy * sp, 0.7 + Math.random() * 0.6, [255, 250, 226], 3);
      else this.particles.add(x, y, fx * sp * 0.9, fy * sp * 0.9, 1 + Math.random(), [236, 246, 240], 0);
    }
  }

  /**
   * Meditation: stay still, untouched, for a few seconds and the koi starts breathing slowly
   * (soft rings swell and settle with each breath, a singing bowl marks it), the water calms, and the koi around
   * come to swim gently around it. Touching the controls ends it.
   */
  private meditation(dt: number, dx: number, dy: number) {
    const p = this.player.body;
    const still = this.playing && !this.paused && !this.tp && Math.hypot(dx, dy) < 0.12 && Math.abs(p.speed) < 6;
    this.stillT = still ? this.stillT + dt : 0;
    const target = this.stillT > 5 ? 1 : 0;
    this.med = Math.max(0, Math.min(1, this.med + (target - this.med > 0 ? dt * 0.45 : -dt * 3)));
    this.surface.calm = this.med;
    // the crystal cave has a roof: no rain or snow falls in it (the rain is still heard, the lightning still seen)
    this.surface.shelter = this.biomeW.crystal;
    if (this.med > 0.01) {
      const prev = this.breathT % 10;
      this.breathT += dt;
      const ph = this.breathT % 10;               // breathe in for 4 s, out for 6 s
      if (ph < prev && this.med > 0.5) { sound.bowl(); this.buzz('tick'); }
    } else this.breathT = 0;
  }

  /** the garden's eggs hatch after a while of play, wherever the koi is: a young koi joins the collection */
  private hatch() {
    const eggs = this.save.garden?.eggs;
    if (!this.playing || !eggs || (eggs.due ? Date.now() < eggs.due : this.save.playTime < eggs.at)) return;
    const gd = this.save.garden!;
    gd.eggs = undefined;
    const child = breed(speciesById(eggs.pair[0]), speciesById(eggs.pair[1]), eggs.seed, eggs.luck);
    (this.save.bred ??= {})[child.id] = [eggs.pair[0], eggs.pair[1]];
    this.save.koi.push({ uid: child.id, level: 1, exp: 0, stars: 0, caught: Date.now() });
    gd.last = child.id;
    if (gd.koi.length < 2) gd.koi.push(child.id);
    sound.captureDone(child.rarity);
    this.buzz('rare');
    this.stats.born++;
    this.persist();
    this.onCapture?.({ species: child, isNew: true, stars: 0, exp: 0, levelsGained: 0, level: this.owned.level, born: true });
  }

  /**
   * A light, transparent white veil over the currents (streams and carrier currents), so you can
   * see where the water runs; soft-edged (a coarse grid smoothed when scaled up), lighter at night.
   */
  private drawCurrentVeil(ctx: CanvasRenderingContext2D, v: View) {
    const C = 8, ppu = v.ppu;
    const x0 = Math.floor((v.camX - v.w / 2 / ppu) / C) - 1, y0 = Math.floor((v.camY - v.h / 2 / ppu) / C) - 1;
    const cw = Math.ceil(v.w / ppu / C) + 3, ch = Math.ceil(v.h / ppu / C) + 3;
    const key = x0 + ',' + y0 + ',' + cw + ',' + ch;
    if (key !== this.veilKey) {
      this.veilKey = key;
      if (this.veilCv.width !== cw || this.veilCv.height !== ch) { this.veilCv.width = cw; this.veilCv.height = ch; }
      const img = this.veilCtx.createImageData(cw, ch);
      let any = false;
      for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
        const ix = x0 + i, iy = y0 + j, k = (ix + 32768) * 65536 + (iy + 32768);
        let w = this.veilCache.get(k);
        if (w === undefined) {
          const X = (ix + 0.5) * C, Y = (iy + 0.5) * C;
          w = Math.max(streamAt(X, Y), jetAt(X, Y));
          if (this.veilCache.size > 60000) { this.veilCache.clear(); diag.load('cache', 'clear', { name: 'veil' }); }
          this.veilCache.set(k, w);
        }
        const a = smoothstep(0.12, 0.85, w);
        if (a <= 0) continue;
        any = true;
        const q = (j * cw + i) * 4;
        img.data[q] = 255; img.data[q + 1] = 255; img.data[q + 2] = 255; img.data[q + 3] = a * 255;
      }
      this.veilAny = any;
      this.veilCtx.putImageData(img, 0, 0);
    }
    if (!this.veilAny) return;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.14 * (0.5 + 0.5 * this.env.daylight);
    ctx.drawImage(this.veilCv, Math.round((x0 * C - v.camX) * ppu + v.w / 2), Math.round((y0 * C - v.camY) * ppu + v.h / 2), cw * C * ppu, ch * C * ppu);
    ctx.restore();
  }

  /** Streams gently carry koi along. */
  private applyCurrent(b: KoiBody, strength: number, dt: number, sf: number) {
    if (strength < 0.02) return;
    const [fx, fy] = streamFlow(b.x, b.y);
    const k = strength * 34 * sf * dt;
    b.place(b.x + fx * k, b.y + fy * k);
  }

  /** Flow streaks and specks drifting along streams, showing which way the current runs. */
  private streamFx(dt: number, sf: number) {
    if (this.biomeW.stream < 0.05 && this.biomeW.garden > 0.95) return;
    const v = this.view;
    this.flowT += dt * (this.quality === 0 ? 18 : 42);
    const W = v.w / v.ppu, H = v.h / v.ppu;
    while (this.flowT > 1) {
      this.flowT--;
      const x = v.camX + (Math.random() - 0.5) * W * 1.1, y = v.camY + (Math.random() - 0.5) * H * 1.1;
      const w = biomeAt(x, y, {} as BiomeW).stream;
      if (w < 0.35) continue;
      const [fx, fy] = streamFlow(x, y);
      const speed = (34 + Math.random() * 26) * sf * w;
      if (Math.random() < 0.7) this.particles.add(x, y, fx * speed, fy * speed, 1.4 + Math.random() * 1.2, [232, 248, 246], 3);
      else this.particles.add(x, y, fx * speed * 0.8, fy * speed * 0.8, 2 + Math.random() * 1.5, [205, 226, 222], 0);
    }
  }

  /** saves (`now`: everything at once, the page is going away) */
  persist(now = false) {
    this.save.env = this.env.s;
    this.save.pos = { x: this.player.body.x, y: this.player.body.y };
    persist(this.save, now);
  }

  /** Sparkles for legendary / mythic koi (and falling stars for mythics). */
  private emitRarityFx(f: Fish, dt: number, fade = 1) {
    const g = f.genome, b = f.body;
    if (!g.sparkle || fade < 0.3) return;
    const rate = f.species.rarity === 6 ? 30 : 7;
    if (Math.random() < dt * rate) {
      // anywhere around the body (both flanks, head and tail), drifting outwards in every direction
      const i = Math.floor(Math.random() * b.rx.length);
      const a = Math.random() * Math.PI * 2, rr = b.length * b.aspect * 0.5 + 1 + Math.random() * 4;
      const sp = 3 + Math.random() * 5;
      this.particles.add(b.rx[i] + Math.cos(a) * rr, b.ry[i] + Math.sin(a) * rr, Math.cos(a) * sp, Math.sin(a) * sp, 0.9 + Math.random() * 0.8, g.sparkle, 1);
    }
    if (f.species.rarity === 6 && Math.random() < dt * 8) {
      const hue: RGB[] = [[255, 180, 220], [180, 220, 255], [255, 240, 170], [190, 255, 210]];
      // star dust in a halo all around the koi, slowly drifting outwards
      const a = Math.random() * Math.PI * 2, rr = b.length * (0.55 + Math.random() * 0.5);
      this.particles.add(b.x + Math.cos(a) * rr, b.y + Math.sin(a) * rr, Math.cos(a) * 6, Math.sin(a) * 6, 1.3, hue[(Math.random() * 4) | 0], 1);
    }
  }

  private updateNpcs(dt: number, realDt: number, sf: number, playerPace: number) {
    const p = this.player.body;
    const v = this.view;
    const viewR = Math.hypot(v.w, v.h) / 2;
    // same koi density on screen as before: count from the screen area at the reference pixel size
    const z2 = this.shownZoom * this.shownZoom;
    const want = Math.max(4, 7 + Math.round((v.w * v.h * z2) / 30000) + this.mods.density - (2 - this.quality) * 2);
    while (this.npcs.filter(n => !n.dying).length < want) this.spawnNpc(p, viewR, sf);

    const mid = Math.floor(BODY_MID);
    // pick the single closest koi we are befriending
    let target: Npc | null = null, best = 1e9;
    for (const n of this.npcs) {
      if (n.dying || n.flee > 0) continue;
      const d = captureGap(p, n.body, this.mods.reach);
      if (d < 1 && d < best) { best = d; target = n; }
    }

    let shimmer = 0;
    for (const n of this.npcs) {
      const b = n.body;
      const r = n.species.rarity;
      const dist = Math.hypot(b.x - p.x, b.y - p.y);
      if (dist > viewR * 2.2) n.dying = true;
      if (n.spirit && this.env.daylight > 0.45) n.dying = true;      // spirits fade at dawn
      n.fade = clamp(n.fade + (n.dying ? -realDt * (n.captured ? 2.2 : 1) : realDt) * 0.8, 0, 1);
      if (r === 6 && !n.dying) shimmer = Math.max(shimmer, clamp(1 - dist / (viewR * 1.2), 0, 1));

      // startle: rare koi dislike being rushed head-on (never right after calming down)
      const skit = SKITTISH[r] * (1 - this.mods.calm);
      const closing = dist > 0 ? (Math.cos(p.heading) * (b.x - p.x) + Math.sin(p.heading) * (b.y - p.y)) / dist : 0;
      if (this.playing && skit > 0 && n.flee <= 0 && n.calmT <= 0 && !n.dying && dist < (p.length + b.length) * 1.1
        && playerPace > 0.95 - skit * 0.3 && closing > 0.6 && Math.random() < dt * 4 * skit) {
        n.flee = 1.6 + skit * 1.6;
        n.calmT = n.flee + 4;
        n.progress *= 0.5;
        sound.startle();
        this.surface.ripple(b.x, b.y, b.length * 0.5, 0.9, 1);
      }
      n.calmT = Math.max(0, n.calmT - dt);
      n.flee = Math.max(0, n.flee - dt);

      let tx: number, ty: number, pace: number;
      const engaged = n === target && this.playing;
      if (n.flee <= 0) { n.fromX = undefined; n.fromY = undefined; }
      if (n.flee > 0) {
        const ox = n.fromX ?? p.x, oy = n.fromY ?? p.y, od = Math.hypot(b.x - ox, b.y - oy) || 1;
        tx = (b.x - ox) / od; ty = (b.y - oy) / od;
        pace = 1;
        n.wander = Math.atan2(ty, tx);
      } else if (this.med > 0.5 && dist < viewR * 1.2 && !engaged) {
        // the koi is meditating: the others come and circle it slowly
        const ang = Math.atan2(b.y - p.y, b.x - p.x) + 0.5;
        const R = (p.length + b.length) * 0.9;
        tx = p.x + Math.cos(ang) * R - b.x; ty = p.y + Math.sin(ang) * R - b.y;
        const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
        pace = 0.22;
        n.wander = Math.atan2(ty, tx);
      } else if (engaged) {
        // a befriended koi swims calmly and steadily alongside
        tx = Math.cos(n.wander); ty = Math.sin(n.wander);
        pace = 0.32;
        n.wander += (vnoise(this.time * 0.1, n.seed) - 0.5) * dt * 0.6;
      } else {
        n.wander += (vnoise(this.time * 0.15, n.seed) - 0.5) * dt * 2.4;
        tx = Math.cos(n.wander); ty = Math.sin(n.wander);
        if (dist > viewR * 1.3) { tx += (p.x - b.x) / dist * 0.8; ty += (p.y - b.y) / dist * 0.8; }
        const pr = p.length * 1.1 + b.length;
        if (dist < pr && !engaged && this.fx.lureT <= 0 && this.fx.gravT <= 0) { tx += (b.x - p.x) / dist * 0.9; ty += (b.y - p.y) / dist * 0.9; }
        pace = n.pace * (0.75 + 0.5 * vnoise(this.time * 0.1, n.seed + 50));
      }
      const pull = (this.fx.lureT > 0 ? this.fx.lureK : 0) + (dist < viewR ? this.mods.magnet : 0);
      if (pull > 0 && n.flee <= 0 && dist > (p.length + b.length) * 0.5) {
        tx += (p.x - b.x) / dist * pull * 6; ty += (p.y - b.y) / dist * pull * 6;
        pace = Math.max(pace, Math.min(1, 0.45 + pull * 0.4));
      }
      for (const m of this.npcs) {
        if (m === n) continue;
        const ddx = b.x - m.body.x, ddy = b.y - m.body.y, dd = Math.hypot(ddx, ddy);
        if (dd < b.length * 1.1 && dd > 0) { tx += ddx / dd * 0.6; ty += ddy / dd * 0.6; }
      }
      const tl = Math.hypot(tx, ty) || 1;
      if (n.flee <= 0) n.wander += angleDiff(n.wander, Math.atan2(ty, tx)) * dt * 0.8;
      b.update(dt, (tx / tl) * pace, (ty / tl) * pace, 64 * (b.length / BASE_LEN) * (n.flee > 0 ? 1.1 : 1), this.time);
      if (this.biomeW.stream > 0.02) this.applyCurrent(b, biomeAt(b.x, b.y, {} as BiomeW).stream, dt, sf);
      if (this.inJet) this.applyJet(b, dt);
      // Gravity Well: a real pull that glides the koi toward you, faster the further it is
      // only koi visible on screen are drawn in, gently
      const onScreen = Math.abs(b.x - v.camX) < v.w / (2 * v.ppu) && Math.abs(b.y - v.camY) < v.h / (2 * v.ppu);
      if (this.fx.gravT > 0 && !n.dying && onScreen) {
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        const close = (p.length + b.length) * 0.65;
        if (d > close) {
          const stepLen = Math.min(d - close, (14 + d * 0.42) * this.fx.gravK * realDt);
          b.place(b.x + (p.x - b.x) / d * stepLen, b.y + (p.y - b.y) / d * stepLen);
          n.wander = Math.atan2(p.y - b.y, p.x - b.x);
          if (Math.random() < realDt * 6) this.particles.add(b.x, b.y, (p.x - b.x) / d * 40, (p.y - b.y) / d * 40, 0.9, [200, 190, 255], 2, () => [p.x, p.y]);
        }
      }

      // befriending progress
      if (engaged && !n.dying) {
        const align = Math.cos(angleDiff(p.heading, b.heading));
        const still = this.mods.stillCapture && playerPace < 0.1;
        // while time is held the koi barely moves: staying beside it, facing the same way, is enough
        const held = this.timeK < 0.6;
        const together = (align > 0.45 && (playerPace > 0.08 || held) && playerPace < 0.95) || still;
        const rate = (this.mods.capture / CAPTURE_TIME[r]) * (together ? 1 : align > 0 ? 0.25 : 0);
        n.progress += rate * realDt;
        if (!this.save.hints?.includes('capture')) {
          (this.save.hints ??= []).push('capture');
          this.onHint?.('capture.hint');
        }
        const step = Math.floor(n.progress * 5);
        if (step > n.ticks && step < 5) { n.ticks = step; sound.captureTick(step, r); this.buzz('tick'); this.surface.ripple(b.px[mid], b.py[mid], b.length * 0.35, 0.8, 0.9); }
        if (n.progress >= 1) this.capture(n);
      } else if (!n.dying) {
        n.progress = Math.max(0, n.progress - dt * 0.3);
        n.ticks = Math.floor(n.progress * 5);
      }
      // the ring eases in with a little overshoot and fades out (a koi befriended or let go)
      const ringTo = n.progress > 0.001 && !n.captured ? 1 : 0;
      n.ringA = clamp((n.ringA ?? 0) + (ringTo ? realDt * 4 : -realDt * 3), 0, 1);
      this.emitRarityFx(n, dt, n.fade);
      this.emitWake(n, dt, b.speed / (64 * (b.length / BASE_LEN)), n.fade);
      this.swimDepth(n, dt, n.seed);
    }
    const before = this.npcs.length;
    this.npcs = this.npcs.filter(n => !(n.dying && n.fade <= 0));
    if (this.npcs.length < before) diag.load('npc', 'gone', { n: this.npcs.length, gone: before - this.npcs.length });

    this.mythicNear = shimmer;
    this.shimmerT -= dt;
    if (shimmer > 0 && this.shimmerT <= 0) { this.shimmerT = 0.22; sound.shimmer(shimmer); }
  }

  private spawnNpc(p: KoiBody, viewR: number, _sf: number, forced?: ReturnType<typeof rollRarity>): Npc {
    const a = this.rng() * TAU, d = viewR * (1.05 + this.rng() * 0.5);
    const x = p.x + Math.cos(a) * d, y = p.y + Math.sin(a) * d;
    // the odds only depend on the koi's own luck (not on the place)
    const luck = this.mods.luck;
    // under a bright moon, very rarely, a spirit koi: translucent, glowing, of a rare kind
    const w = this.env.weather;
    const moonlit = 1 - this.env.daylight > 0.6 && this.sky.moonFullness(this.env) > 0.45 && w.cloud < 0.5 && w.rain < 0.1;
    const spirit = !forced && moonlit && this.rng() < 0.03;
    const rarity = forced ?? (spirit ? Math.max(4, rollRarity(this.rng, luck * 3)) as ReturnType<typeof rollRarity> : rollRarity(this.rng, luck));
    const species = randomSpecies(this.rng, rarity);
    const genome = genomeOf(species);
    const len = BASE_LEN * (WILD_SIZE[0] + this.rng() * (WILD_SIZE[1] - WILD_SIZE[0])) * (genome.scale ?? 1);
    const body = new KoiBody(x, y, this.rng() * TAU, len);
    body.aspect = aspectFor(len / (BASE_LEN * (genome.scale ?? 1))); // bigger wild koi are longer, a bit wider
    const npc: Npc = {
      body, genome, species, sprite: new KoiSprite(), depth: 0.5, baseDepth: 0.22 + this.rng() * 0.55, kissT: 2 + this.rng() * 8,
      wander: this.rng() * TAU, pace: 0.22 + this.rng() * 0.3, seed: this.rng() * 1000, fade: 0, dying: false,
      progress: 0, ticks: 0, flee: 0, calmT: 0, captured: false, spirit, seq: this.npcSeq++,
    };
    this.npcs.push(npc);
    diag.load('npc', forced !== undefined ? 'forced' : viewR ? 'density' : 'near', { r: rarity, n: this.npcs.length, spirit: spirit ? 1 : undefined });
    return npc;
  }

  private capture(n: Npc) {
    n.dying = true; n.captured = true; n.progress = 1;
    diag.event('capture', { r: n.species.rarity, auto: this.autoplay && this.time - this.manualT > 2.5 ? 1 : 0, held: this.timeK < 0.9 ? 1 : 0 });
    const s = n.species, r = s.rarity, b = n.body;
    const col = rarityRGB[r];
    const mid = Math.floor(BODY_MID);
    this.particles.burst(b.px[mid], b.py[mid], 18 + r * 6, b.length * 1.6, col, r >= 2 ? 1 : 0);
    const pb = this.player.body;
    for (let i = 0; i < 12 + r * 5; i++) {
      const a = Math.random() * TAU, sp = b.length * (1 + Math.random() * 1.5);
      this.particles.add(b.px[mid], b.py[mid], Math.cos(a) * sp, Math.sin(a) * sp, 1.1 + Math.random() * 0.5, mix(col, [255, 255, 255], 0.4), 2, () => [pb.px[mid], pb.py[mid]]);
    }
    for (let i = 0; i < 2 + Math.min(3, r); i++) setTimeout(() => this.surface.ripple(b.px[mid], b.py[mid], b.length * (0.5 + i * 0.4), 1, 1.6), i * 140);
    sound.captureDone(r);
    this.buzz(r >= 4 ? 'rare' : r >= 2 ? 'success' : 'medium');
    this.stats.caught++;
    this.stats.byBiome[this.biome] = (this.stats.byBiome[this.biome] ?? 0) + 1;

    let owned = findKoi(this.save, s.id);
    const isNew = !owned;
    if (!owned) { owned = { uid: s.id, level: 1, exp: 0, stars: 0, caught: Date.now() }; this.save.koi.push(owned); }
    else { owned.stars = Math.min(5, owned.stars + 1); touchKoi(owned); }
    const lucky = Math.random() < this.mods.doubleChance;
    const exp = Math.round(CAPTURE_EXP[r] * (isNew ? 1 : 1.5) * (1 + this.owned.level * 0.08) * this.mods.exp * (lucky ? 2 : 1));
    this.fx.surgeT = 3;
    const before = this.owned.level;
    const levelsGained = this.gainExp(exp);
    if (levelsGained) setTimeout(() => this.buzz('success'), 450);
    this.persist();
    this.onCapture?.({ species: s, isNew, stars: owned.stars, exp, levelsGained, level: before + levelsGained });
  }

  // ---------------------------------------------------------------- render

  render(dt: number) {
    const ctx = this.ctx;
    const v = this.view;
    this.applyCanvas();
    v.ppu = 1;
    v.zoom = this.shownZoom;
    v.camX = Math.round(this.cam.x * v.ppu) / v.ppu;
    v.camY = Math.round(this.cam.y * v.ppu) / v.ppu;
    v.subX = this.cam.x - v.camX; v.subY = this.cam.y - v.camY;
    this.slide();
    const env = this.env, pal = env.palette, w = env.weather;

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    this.floor.draw(ctx, v, this.time);
    diag.lap('floor');
    this.decor.quality = this.quality;
    // the koi brushing through kelp bend it: a few points along each spine, with their speed
    const push = this.decor.pushers;
    push.length = 0;
    for (const f of [this.player, ...this.npcs]) {
      const b = f.body, vx = Math.cos(b.heading) * b.speed, vy = Math.sin(b.heading) * b.speed;
      for (const i of [0, 4, 8, 12]) push.push({ x: b.px[i], y: b.py[i], r: b.length * (i === 12 ? 0.07 : 0.12), vx, vy });
    }
    this.decor.drawFloor(ctx, v, env, this.time);
    diag.lap('decorFloor');
    const fc: FaunaCtx = {
      v, env, time: this.time, dt, player: this.player.body, surface: this.surface,
      koi: [this.player.body, ...this.npcs.filter(n => !n.dying).map(n => n.body)],
      pads: [],
      plop: () => { if (this.playing) sound.amb?.drop(0.05); },
      startle: (x, y, r) => {
        for (const n of this.npcs) {
          if (n.dying || n.flee > 0.3 || Math.hypot(n.body.x - x, n.body.y - y) > r + n.body.length * 0.5) continue;
          n.flee = 1.2 + Math.random() * 0.8; n.fromX = x; n.fromY = y; n.progress *= 0.8;
          this.surface.ripple(n.body.x, n.body.y, n.body.length * 0.4, 0.8, 1);
        }
      },
      swish: () => { if (this.playing) { sound.swish(0.35); this.buzz('light'); } },
      cutKoi: c => {
        for (const { sprite: s } of [...this.npcs, this.player]) if (s.w) c.drawImage(s.canvas, 0, 0, s.w, s.h, s.ox, s.oy, s.w, s.h);
      },
    };
    this.fauna.drawFloor(ctx, fc);
    diag.lap('faunaFloor');

    // every biome has its own water: clearer over shallows, milky, golden, dark... (see WATER)
    const wl = waterLook(this.floorW);
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = css(mix(pal.water, [255, 255, 255], clamp(0.42 + wl.clear, 0.2, 0.97)));
    ctx.fillRect(0, 0, v.w, v.h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = css(mix(pal.water, wl.tint, Math.min(0.8, wl.tintK)), (pal.waterAlpha * 0.55 + w.cloud * 0.05) * clamp(1 - wl.veil, 0.1, 1.5));
    ctx.fillRect(0, 0, v.w, v.h);

    // caustics are part of the pond's identity: always drawn (moonlight keeps them alive at night,
    // the night tint applied later dims them naturally)
    const sunOrMoon = 0.6 + 0.4 * env.daylight;
    this.causticT += dt * (1 - this.med * 0.7);
    this.caustics.draw(ctx, v, this.causticT, 0.042 * pal.caustic * Math.max(0.1, 1 + wl.caustic) * sunOrMoon * (1 - w.cloud * 0.35) * (1 + w.fog * 0.6));


    diag.lap('water');
    const look = { water: pal.water, depthTint: 0, light: 1, time: this.time };
    // the wild koi deepest first; the koi you swim with always on top of them all (its depth changes
    // as it rises and dives, and sorting it with them made it slip under a wild koi mid-swim)
    const fishes: Fish[] = [...this.npcs].sort((a, b) => b.depth - a.depth);
    fishes.push(this.player);
    // at 60 frames a second and more, the other koi are redrawn every other frame (half of them
    // each frame), simply moved with the camera and their swim in between: their tails sway at
    // 30 Hz, which nobody can tell apart. Below ~45 (the wallpaper's 30) that would be 15 Hz, a
    // visible stutter: then every koi is redrawn every frame
    const fr = ++this.rasterFrame;
    this.frameDt += ((dt || this.frameDt) - this.frameDt) * 0.1;
    const halve = this.frameDt < 1 / 45;
    for (const f of fishes) {
      const sp = f.sprite, b = f.body;
      if (halve && f !== this.player && ((fr + (f as Npc).seq) & 1) && sp.follow(fr, b.x, b.y, v)) continue;
      look.depthTint = (0.05 + f.depth * 0.45) * (f.genome.glow ? 0.5 : 1);
      rasterizeKoi(sp, b, f.genome, v, look);
      sp.mark(fr, b.x, b.y, v);
    }
    diag.lap('koiRaster');
    const fadeOf = (f: Fish) => ('fade' in f ? (f as Npc).fade * ((f as Npc).spirit ? 0.42 + 0.1 * Math.sin(this.time * 1.4 + f.body.x * 0.01) : 1) : 1);
    for (const f of fishes) {
      const s = f.sprite;
      if (!s.w || (this.tp && f === this.player) || (f as Npc).spirit) continue;
      const off = Math.max(1, Math.round(f.body.length * v.ppu * (0.05 + f.depth * 0.22)));
      ctx.globalAlpha = fadeOf(f);
      ctx.drawImage(s.shadow, 0, 0, s.w, s.h, s.ox + off, s.oy + Math.round(off * 1.3), s.w, s.h);
    }
    for (const f of fishes) {
      const s = f.sprite;
      if (!s.w) continue;
      ctx.globalAlpha = fadeOf(f);
      if (this.tp && f === this.player) { this.drawTeleportKoi(ctx, v); continue; }
      ctx.drawImage(s.canvas, 0, 0, s.w, s.h, s.ox, s.oy, s.w, s.h);
    }
    ctx.globalAlpha = 1;
    diag.lap('koiDraw');
    this.decor.drawHigh(ctx, v, env, this.time);
    diag.lap('decorHigh');
    this.fauna.drawWater(ctx, fc);
    diag.lap('faunaWater');
    this.drawCurrentVeil(ctx, v);
    diag.lap('veil');

    this.surface.pads = this.lilies.lastDraws.map(d => ({ x: d.x + d.s.width / 2, y: d.y + d.s.height / 2, r: d.r }));
    this.surface.update(dt, v, env, this.time);
    this.surface.draw(ctx, v, env, this.time);
    diag.lap('surface');
    this.drawCaptureRings(ctx, v);
    if (this.med > 0.02) {
      // the breath: soft rings swelling as the koi breathes in, settling as it breathes out
      const pb = this.player.body, ph = this.breathT % 10, br = ph < 4 ? Math.sin(ph / 4 * Math.PI / 2) : Math.cos((ph - 4) / 6 * Math.PI / 2);
      const cx = (pb.x - v.camX) * v.ppu + v.w / 2, cy = (pb.y - v.camY) * v.ppu + v.h / 2;
      ctx.strokeStyle = '#ffffff';
      for (let i = 0; i < 3; i++) {
        ctx.globalAlpha = this.med * (0.3 - i * 0.08);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(Math.round(cx) + 0.5, Math.round(cy) + 0.5, pb.length * v.ppu * (0.55 + 0.4 * br + i * 0.16), 0, TAU);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    this.drawSenseMarkers(ctx, v);
    diag.lap('rings');

    const pb = this.player.body;
    const psx = (pb.x - v.camX) * v.ppu + v.w / 2, psy = (pb.y - v.camY) * v.ppu + v.h / 2;
    const mid = Math.floor(BODY_MID);
    const msx = (pb.px[mid] - v.camX) * v.ppu + v.w / 2, msy = (pb.py[mid] - v.camY) * v.ppu + v.h / 2;
    const pr = pb.length * v.ppu * 0.3;
    this.lilies.draw(ctx, v, env, this.time, dt, [{ x: psx, y: psy, r: pr }, { x: msx, y: msy, r: pr }]);
    diag.lap('lilies');
    // the frogs sit on the pads as drawn this frame (last frame's spots lag a pixel behind as the view moves: they shook)
    fc.pads = this.lilies.lastDraws.map(d => ({ x: d.x + d.s.width / 2, y: d.y + d.s.height / 2, r: d.r, id: d.id, kind: d.kind }));
    this.fauna.drawPads(ctx, fc);
    this.fauna.drawSky(ctx, fc);
    diag.lap('faunaSky');
    this.decor.drawAir(ctx, v, env, this.time, dt, this.surface);
    diag.lap('decorAir');

    this.surface.drawAir(ctx);
    diag.lap('rain');

    if (w.fog > 0.02) {
      const ft = 128 * 3;
      const fx = ((this.time * 4 - v.camX * v.ppu * 1.1) % ft + ft) % ft, fy = ((this.time * 1.5 - v.camY * v.ppu * 1.1) % ft + ft) % ft;
      // a light, drifting mist: the water and its caustic tiles stay readable through it
      ctx.globalAlpha = w.fog * 0.5;
      for (let y = -ft + fy; y < v.h; y += ft) for (let x = -ft + fx; x < v.w; x += ft) ctx.drawImage(this.fogTex, Math.round(x), Math.round(y), ft, ft);
      ctx.globalAlpha = w.fog * 0.12;
      ctx.fillStyle = '#e8eeee';
      ctx.fillRect(0, 0, v.w, v.h);
      ctx.globalAlpha = 1;
    }

    const tn = env.tint;
    if (tn[0] < 254 || tn[1] < 254 || tn[2] < 254) {
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = css(tn);
      ctx.fillRect(0, 0, v.w, v.h);
      ctx.globalCompositeOperation = 'source-over';
    }
    // held time: the pond loses a little colour and cools, so a time ability reads as magic, not a hang
    // (glows, sparkles and fireflies drawn after it keep their colour)
    const held = clamp((1 - this.timeK) / 0.85, 0, 1);
    if (held > 0.01) {
      ctx.globalCompositeOperation = 'saturation';
      ctx.globalAlpha = 0.5 * held;
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, v.w, v.h);
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = held;
      ctx.fillStyle = '#e4ebff';
      ctx.fillRect(0, 0, v.w, v.h);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
    // the sky on the water: moon, stars, aurora, rainbow, golden hours
    diag.lap('overlays');
    this.sky.draw(ctx, v, env, this.time, dt, this.lilies.lastDraws);
    diag.lap('sky');
    // auras glow through the night
    this.drawAuras(ctx, v, fishes, fadeOf, 1 - env.daylight);
    this.surface.drawGlow(ctx, v, this.time);
    this.decor.drawGlow(ctx, v, env, this.time, dt);
    diag.lap('glow');
    this.nightlife.draw(ctx, v, env, this.time, dt, this.player.body, this.npcs.map(n => n.body), this.floorW, this.particles);
    diag.lap('nightlife');
    this.fauna.drawGlow(ctx, fc);
    diag.lap('faunaGlow');
    // moonlight spirits: a pale halo, and motes of light drifting off them
    ctx.globalCompositeOperation = 'lighter';
    for (const n of this.npcs) {
      if (!n.spirit || n.fade <= 0.02) continue;
      const b = n.body, x = (b.x - v.camX) * v.ppu + v.w / 2, y = (b.y - v.camY) * v.ppu + v.h / 2, R = b.length * 0.9;
      const g = ctx.createRadialGradient(x, y, 0, x, y, R);
      g.addColorStop(0, `rgba(190,225,255,${(0.28 * n.fade).toFixed(3)})`);
      g.addColorStop(1, 'rgba(190,225,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - R, y - R, R * 2, R * 2);
      if (Math.random() < dt * 10 * n.fade) {
        const i = Math.floor(Math.random() * b.rx.length);
        this.particles.add(b.rx[i] + (Math.random() - 0.5) * 4, b.ry[i] + (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 6, -4 - Math.random() * 5, 1 + Math.random(), [210, 236, 255], 1);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    diag.lap('spirits');
    this.particles.draw(ctx, v);
    diag.lap('particles');
    // far warps: a water veil hides the skipped middle of the journey
    if (this.tp?.ph === 1 && this.tp.far) {
      const u = clamp(this.tp.t / this.tp.dur, 0, 1);
      ctx.globalAlpha = 0.85 * Math.pow(Math.sin(Math.PI * u), 3);
      ctx.fillStyle = css(mix(pal.water, [235, 250, 250], 0.55));
      ctx.fillRect(0, 0, v.w, v.h);
      ctx.globalAlpha = 1;
    }

    if (env.lightning > 0) {
      ctx.globalAlpha = env.lightning * env.lightning * 0.55;
      ctx.fillStyle = '#f4f8ff';
      ctx.fillRect(0, 0, v.w, v.h);
      ctx.globalAlpha = 1;
    }
    ctx.drawImage(this.vignette, 0, 0);
  }

  /**
   * Rare koi light up: their own silhouette, brightened in their glow colour (a drifting rainbow
   * for mythics), pulsing softly and brighter at night. Nothing spills around the koi.
   */
  private drawAuras(ctx: CanvasRenderingContext2D, v: View, fishes: Fish[], fadeOf: (f: Fish) => number, night: number) {
    ctx.globalCompositeOperation = 'lighter';
    for (const f of fishes) {
      const g = f.genome, s = f.sprite;
      if (!g.glow || !s.w || (this.tp && f === this.player)) continue;
      const b = f.body, r = f.species.rarity;
      const pulse = 0.75 + 0.25 * Math.sin(this.time * (r === 6 ? 3 : 1.6) + b.x * 0.01);
      const strength = (r === 4 ? 0.16 : r === 5 ? 0.22 : 0.28) * (1 + night * 0.8) * pulse * fadeOf(f);
      if (strength < 0.01) continue;
      let paint: string | CanvasGradient;
      if (r === 6) {
        // the rainbow runs from head to tail, drifting
        const n = b.rx.length - 1;
        const hx = (b.rx[0] - v.camX) * v.ppu + v.w / 2 - s.ox, hy = (b.ry[0] - v.camY) * v.ppu + v.h / 2 - s.oy;
        const tx = (b.rx[n] - v.camX) * v.ppu + v.w / 2 - s.ox, ty = (b.ry[n] - v.camY) * v.ppu + v.h / 2 - s.oy;
        const grd = s.gctx.createLinearGradient(hx, hy, tx, ty);
        for (let k = 0; k <= 4; k++) grd.addColorStop(k / 4, css(hsl(this.time * 0.15 + k * 0.2)));
        paint = grd;
      } else paint = css(g.glow);
      ctx.globalAlpha = Math.min(1, strength);
      ctx.drawImage(s.lit(paint), 0, 0, s.w, s.h, s.ox, s.oy, s.w, s.h);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Edge arrows pointing to rare koi when a sensing effect is active. */
  private drawSenseMarkers(ctx: CanvasRenderingContext2D, v: View) {
    const min = this.mods.sense;
    if (!min) return;
    const pad = 6;
    for (const n of this.npcs) {
      if (n.dying || n.species.rarity < min) continue;
      const b = n.body;
      let x = (b.x - v.camX) * v.ppu + v.w / 2, y = (b.y - v.camY) * v.ppu + v.h / 2;
      const on = x > 0 && y > 0 && x < v.w && y < v.h;
      const col = n.species.rarity === 6 ? hsl(this.time * 0.3) : rarityRGB[n.species.rarity];
      const bob = Math.sin(this.time * 4 + n.seed) * 1.5;
      if (on) {
        const R = b.length * v.ppu * 0.5 + 5;
        diamond(ctx, Math.round(x), Math.round(y - R + bob), 2, col);
      } else {
        const ang = Math.atan2(y - v.h / 2, x - v.w / 2);
        x = Math.max(pad, Math.min(v.w - pad, x)); y = Math.max(pad, Math.min(v.h - pad, y));
        const ex = Math.round(x - Math.cos(ang) * bob), ey = Math.round(y - Math.sin(ang) * bob);
        diamond(ctx, ex, ey, 3, col);
      }
    }
  }

  /** Pixel ring around the koi being befriended, filling in its rarity color. */
  private drawCaptureRings(ctx: CanvasRenderingContext2D, v: View) {
    const mid = Math.floor(BODY_MID);
    for (const n of this.npcs) {
      const k = n.ringA ?? 0;
      if (k <= 0.01) continue;
      const b = n.body;
      const cx = (b.px[mid] - v.camX) * v.ppu + v.w / 2, cy = (b.py[mid] - v.camY) * v.ppu + v.h / 2;
      // ease out with a soft overshoot: from a bit smaller, swelling just past its size, settling
      const e = 1 - Math.pow(1 - k, 3), grow = 0.72 + 0.28 * e + 0.06 * Math.sin(Math.PI * Math.min(1, k * 1.15));
      const R = (b.length * v.ppu * 0.62 + 3) * grow;
      ctx.globalAlpha = e;
      const steps = Math.ceil(R * 8);
      const col = rarityRGB[n.species.rarity];
      const pulse = 0.7 + 0.3 * Math.sin(this.time * 6);
      // soft dark shadow under the whole ring so it reads on any floor and around big koi
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      for (let i = 0; i < steps; i++) {
        const a = -Math.PI / 2 + (i / steps) * TAU, c = Math.cos(a), s = Math.sin(a);
        ctx.fillRect(Math.round(cx + c * (R - 1)), Math.round(cy + s * (R - 1) + 1), 1, 1);
        ctx.fillRect(Math.round(cx + c * (R + 2)), Math.round(cy + s * (R + 2) + 1), 1, 1);
      }
      // the ring itself, 2 px thick: filled part in the rarity colour (the mythic's runs through the
      // rainbow), the rest dotted white; each colour is set once, not once per dot
      const myth = n.species.rarity === 6;
      ctx.fillStyle = css(col, 0.97);
      for (let i = 0; i < steps; i++) {
        const tt = i / steps;
        if (tt > n.progress) break;
        const a = -Math.PI / 2 + tt * TAU, c = Math.cos(a), s = Math.sin(a);
        if (myth) ctx.fillStyle = css(hsl(tt + this.time * 0.3), 0.97);
        ctx.fillRect(Math.round(cx + c * R), Math.round(cy + s * R), 1, 1);
        ctx.fillRect(Math.round(cx + c * (R + 1)), Math.round(cy + s * (R + 1)), 1, 1);
      }
      ctx.fillStyle = `rgba(255,255,255,${0.5 * pulse})`;
      for (let i = 0; i < steps; i++) {
        const tt = i / steps;
        if (tt <= n.progress || i % 4 >= 2) continue;
        const a = -Math.PI / 2 + tt * TAU, c = Math.cos(a), s = Math.sin(a);
        ctx.fillRect(Math.round(cx + c * R), Math.round(cy + s * R), 1, 1);
        ctx.fillRect(Math.round(cx + c * (R + 1)), Math.round(cy + s * (R + 1)), 1, 1);
      }
      ctx.globalAlpha = 1;
    }
  }
}

const BODY_MID = 6;

/**
 * How close a koi is to being befriended, as a share of the reach (below 1: in the zone). Either
 * side by side as before (middle to middle), or the player's head touching any part of the koi,
 * down to the tip of its tail: coming up from behind, the capture starts as the head meets the tail.
 */
function captureGap(p: KoiBody, n: KoiBody, reachMul: number) {
  const mid = BODY_MID;
  const reach = ((p.length + n.length) * 0.55 + 6) * reachMul;
  const side = Math.hypot(n.px[mid] - p.px[mid], n.py[mid] - p.py[mid]) / reach;
  // the head's touch: its own half width and the koi's (thinner toward the tail)
  const hx = p.px[0], hy = p.py[0], touch = (p.length * p.aspect * 0.1 + n.length * n.aspect * 0.08 + 3) * reachMul;
  let head = 1e9;
  for (let i = 0; i < n.px.length; i++) head = Math.min(head, Math.hypot(n.px[i] - hx, n.py[i] - hy));
  return Math.min(side, head / touch);
}

function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, c: RGB) {
  ctx.fillStyle = 'rgba(20,30,40,0.55)';
  for (let i = -r - 1; i <= r + 1; i++) { const w = r + 1 - Math.abs(i); ctx.fillRect(x - w, y + i, w * 2 + 1, 1); }
  ctx.fillStyle = css(c);
  for (let i = -r; i <= r; i++) { const w = r - Math.abs(i); ctx.fillRect(x - w, y + i, w * 2 + 1, 1); }
}

function hsl(h: number): RGB {
  h = ((h % 1) + 1) % 1;
  const f = (n: number) => { const k = (n + h * 12) % 12; return 255 * (0.72 - 0.28 * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return [f(0), f(8), f(4)];
}

interface PortraitState { b: KoiBody; sp: KoiSprite; genome: KoiGenome; last: number }
const portraits = new WeakMap<HTMLCanvasElement, PortraitState>();

/**
 * Draws a koi genome into a small square canvas (HUD portrait, collection cards, capture card).
 * Each canvas keeps its own body so animated portraits sway smoothly instead of re-rolling a pose
 * every frame; static portraits (time = 0) are fully deterministic.
 */
export function renderPortrait(cv: HTMLCanvasElement, genome: KoiGenome, time = 0) {
  const S = cv.width;
  const c = cv.getContext('2d')!;
  let st = portraits.get(cv);
  if (!st || st.genome !== genome) {
    const h = -Math.PI * 0.72;
    const b = new KoiBody(Math.cos(h) * S * 0.42, Math.sin(h) * S * 0.42, h, S * 0.92);
    b.phase = 0; b.finPhase = 0;
    for (let i = 0; i < 30; i++) b.update(1 / 60, 0, 0, 0, i / 60);
    st = { b, sp: st?.sp ?? new KoiSprite('portrait'), genome, last: time };
    portraits.set(cv, st);
  } else {
    // idle sway in place: the tail keeps a lazy beat, the body never moves
    const dt = Math.min(0.05, Math.max(0, time - st.last));
    st.last = time;
    if (dt > 0) st.b.update(dt, 0, 0, 0, time);
  }
  c.clearRect(0, 0, S, S);
  rasterizeKoi(st.sp, st.b, genome, { camX: 0, camY: 0, ppu: 1, w: S, h: S }, { water: [47, 115, 117], depthTint: 0, light: 1, time });
  if (st.sp.w) c.drawImage(st.sp.canvas, 0, 0, st.sp.w, st.sp.h, st.sp.ox, st.sp.oy, st.sp.w, st.sp.h);
}

let stillSprite: KoiSprite | undefined;
/**
 * A still portrait (collection cards, garden slots): drawn once with one shared sprite, nothing
 * kept per canvas (thousands of cards used to keep two canvases each, for good).
 */
export function stillPortrait(cv: HTMLCanvasElement, genome: KoiGenome) {
  const S = cv.width;
  const c = cv.getContext('2d')!;
  const h = -Math.PI * 0.72;
  const b = new KoiBody(Math.cos(h) * S * 0.42, Math.sin(h) * S * 0.42, h, S * 0.92);
  b.phase = 0; b.finPhase = 0;
  for (let i = 0; i < 30; i++) b.update(1 / 60, 0, 0, 0, i / 60);
  const sp = (stillSprite ??= new KoiSprite('portrait'));
  c.clearRect(0, 0, S, S);
  rasterizeKoi(sp, b, genome, { camX: 0, camY: 0, ppu: 1, w: S, h: S }, { water: [47, 115, 117], depthTint: 0, light: 1, time: 0 });
  if (sp.w) c.drawImage(sp.canvas, 0, 0, sp.w, sp.h, sp.ox, sp.oy, sp.w, sp.h);
}
