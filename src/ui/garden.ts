import { sound } from '../audio/sound';
import { mulberry32, TAU } from '../core/math';
import type { Game } from '../game/game';
import { stillPortrait } from '../game/game';
import { KoiBody } from '../game/koi/body';
import { genomeOf, speciesById } from '../game/koi/catalog';
import type { Collection } from './collection';
import { findKoi } from '../save/save';
import type { KoiGenome } from '../game/koi/genome';
import { KoiSprite, rasterizeKoi, type View } from '../game/koi/render';
import { emitWake, swimDepth, type WaterKoi } from '../game/koi/water';
import { cbtn, el, ICONS, tx } from './dom';
import { KoiDetail, koiCard, swimAction } from './koicard';
import { GARDEN_BIOMES, spotOf } from './gardenbiome';
import { BiomeDecor } from '../game/world/decor';
import { LilyPads, Surface } from '../game/world/surface';
import type { Environment } from '../game/world/environment';
import { biomeAt, type BiomeId, type BiomeW } from '../game/world/biomes';
import { Caustics, noiseTile, PondFloor } from '../game/world/pond';
import { Sky } from '../game/world/sky';
import { NightLife } from '../game/world/nightlife';
import { Fauna } from '../game/world/fauna';
import { Particles } from '../game/particles';
import { paintVignette, renderWorld, WaterField, type World } from '../game/scene';
import { aspectFor, BASE_LEN, MAX_LEVEL, sizeFactor } from '../game/progression';
import { getLang, onLang, t, type Key } from '../i18n';
import { diag } from '../core/diag';

export const GARDEN_SIZE = 2;
/** how long eggs take to hatch, in seconds (by the clock: they ripen even with the game closed) */
export const HATCH_TIME = 3600;

/**
 * A koi of the garden. It swims from place to place: picks a spot of the pond (away from the banks
 * and the others), glides there at its own pace, sometimes lingers a while, then picks another.
 * `dir` is the heading it aims for, turned toward its goal at a calm rate (no endless circling).
 * Its body lives in world units, at the very spot of the biome the garden shows.
 */
interface Resident extends WaterKoi {
  uid: string; level: number; genome: KoiGenome; sprite: KoiSprite;
  tx: number; ty: number; dir: number; pace: number; rest: number; seed: number;
}

/**
 * A little living pond of your own: a piece of the real pond, in the biome you chose, drawn exactly
 * as the open water is (same floor, water, caustics, surface, scenery, light, reflections, at the
 * same pixel size). The koi you place there swim in it, and two of them can raise a young koi.
 */
class GardenPond implements World {
  canvas = el('canvas', 'garden-pond');
  private ctx: CanvasRenderingContext2D;
  /** the art pixels of the view (one per world unit, as in the open pond) */
  W = 160; H = 100;
  floor = new PondFloor();
  caustics = new Caustics();
  surface = new Surface();
  lilies = new LilyPads();
  decor = new BiomeDecor();
  sky = new Sky();
  nightlife = new NightLife();
  fauna = new Fauna();
  water = new WaterField();
  particles = new Particles();
  fogTex = noiseTile(128, 9, 2.5, [236, 242, 242], 0.3, 0.78);
  vignette = document.createElement('canvas');
  private view: View = { camX: 0, camY: 0, ppu: 1, w: 160, h: 100, zoom: 1 };
  private floorW = {} as BiomeW;
  /** a koi in the pond was tapped */
  onPick?: (uid: string) => void;
  /** the pond's season, light and weather (the open pond's own) */
  env?: Environment;
  private fish: Resident[] = [];
  private raf = 0;
  private last = 0;
  private time = 0;
  private causticT = 0;
  eggs = 0;      // 0: none, else incubation progress 0..1
  /** the biome the garden is a piece of */
  biome: BiomeId = 'garden';

  constructor() {
    this.ctx = this.canvas.getContext('2d')!;
    this.size(160, 100);
    this.moveTo('garden');
    // tapping a koi opens it; the cursor says which ones can be tapped
    this.canvas.addEventListener('click', e => { const f = this.hit(e); if (f) this.onPick?.(f.uid); });
    this.canvas.addEventListener('pointermove', e => { this.canvas.style.cursor = this.hit(e) ? 'pointer' : ''; });
  }

  /** the view's size in art pixels (from the room the sheet has, at the open pond's pixel size) */
  private sized = false;
  size(W: number, H: number) {
    W = Math.max(40, Math.round(W)); H = Math.max(40, Math.round(H));
    // the very first time always applies (the canvas starts at the browser's own 300 × 150)
    if (this.sized && W === this.W && H === this.H && this.canvas.width === W && this.canvas.height === H) return;
    this.sized = true;
    const v = this.view;
    // the koi stay where they were relative to the middle
    for (const f of this.fish) { f.body.place(v.camX + (f.body.x - v.camX) * W / this.W, v.camY + (f.body.y - v.camY) * H / this.H); f.tx = f.body.x; f.ty = f.body.y; }
    this.W = W; this.H = H;
    this.canvas.width = W; this.canvas.height = H;
    this.ctx.imageSmoothingEnabled = false;
    v.w = W; v.h = H;
    paintVignette(this.vignette, W, H);
  }

  /** the garden takes the look of a biome: it moves to a spot well inside it (its scenery's caches go) */
  setBiome(b: BiomeId) {
    if (b === this.biome) return;
    this.moveTo(b);
  }
  private moveTo(b: BiomeId) {
    this.biome = b;
    const v = this.view, at = spotOf(b, 420);
    const dx = at.x - v.camX, dy = at.y - v.camY;
    v.camX = at.x; v.camY = at.y;
    for (const f of this.fish) { f.body.place(f.body.x + dx, f.body.y + dy); f.tx += dx; f.ty += dy; }
    this.decor = new BiomeDecor();
    this.decor.kelpUp = true; // in the garden the kelp always rises up the screen
    this.lilies = new LilyPads();
    this.fauna = new Fauna();
    this.surface = new Surface();
    biomeAt(at.x, at.y, this.floorW, true);
  }

  /** the koi under the pointer (generous: a finger is wide), or none */
  private hit(e: MouseEvent): Resident | undefined {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width) return;
    const v = this.view;
    const x = v.camX + ((e.clientX - r.left) * this.W / r.width - this.W / 2), y = v.camY + ((e.clientY - r.top) * this.H / r.height - this.H / 2);
    let best: Resident | undefined, bd = Infinity;
    for (const f of this.fish) {
      const b = f.body, reach = Math.max(12, b.length * 0.22);
      for (let i = 0; i < b.px.length; i++) {
        const d = Math.hypot(b.px[i] - x, b.py[i] - y);
        if (d < reach && d < bd) { bd = d; best = f; }
      }
    }
    return best;
  }

  /** the koi swimming here, each at its own level's size, as in the open pond */
  setFish(list: { uid: string; level: number }[]) {
    const keep = new Map(this.fish.map(f => [f.uid, f]));
    const v = this.view;
    this.fish = list.map(({ uid, level }, i) => {
      const old = keep.get(uid);
      const g = old?.genome ?? genomeOf(speciesById(uid));
      const len = BASE_LEN * sizeFactor(level) * (g.scale ?? 1);
      if (old) {
        if (old.level !== level) { old.level = level; old.body.setLength(len); old.body.aspect = aspectFor(sizeFactor(level)); }
        return old;
      }
      // spread across the pond (left, right, then the middle), so they start well apart
      const side = [0.26, 0.74, 0.5][i % 3];
      const body = new KoiBody(v.camX + this.W * (side - 0.5 + (Math.random() - 0.5) * 0.08), v.camY + this.H * (0.3 * Math.random() - 0.15), Math.random() * TAU, len);
      body.aspect = aspectFor(sizeFactor(level));
      // it drifts up and down and kisses the surface like any koi (wakes, rings and bubbles included)
      return { uid, level, body, genome: g, sprite: new KoiSprite('garden'), tx: body.x, ty: body.y, dir: body.heading, pace: 0.6, rest: 0,
        depth: 0.3, baseDepth: 0.22 + Math.random() * 0.2, kissT: 2 + Math.random() * 8, seed: Math.random() * 100 };
    });
  }

  /** a new spot to swim to: inside the banks, a fair way off, not where another koi is */
  private pickGoal(f: Resident, m: number) {
    const b = f.body, v = this.view;
    const x0 = v.camX - this.W / 2, y0 = v.camY - this.H / 2;
    let best = { x: b.x, y: b.y }, score = -Infinity;
    for (let i = 0; i < 8; i++) {
      const x = x0 + m + Math.random() * Math.max(1, this.W - 2 * m), y = y0 + m + Math.random() * Math.max(1, this.H - 2 * m);
      const far = Math.hypot(x - b.x, y - b.y);
      let crowd = Infinity;
      for (const o of this.fish) if (o !== f) crowd = Math.min(crowd, Math.hypot(x - o.body.x, y - o.body.y), Math.hypot(x - o.tx, y - o.ty));
      // somewhere a fair way off, rather ahead than behind, away from the others
      const ahead = Math.cos(Math.atan2(y - b.y, x - b.x) - b.heading);
      const sc = Math.min(far, Math.min(this.W, this.H) * 0.6) + Math.min(crowd, 120) * 0.8 + ahead * 35;
      if (sc > score) { score = sc; best = { x, y }; }
    }
    f.tx = best.x; f.ty = best.y;
    f.pace = 0.5 + Math.random() * 0.4;
  }

  start() {
    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    const loop = (now: number) => {
      // the next frame is asked first: whatever happens in this one, the garden keeps living
      this.raf = requestAnimationFrame(loop);
      // the first frame's time can be a little before the moment the loop started: never a negative step
      const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
      this.last = now;
      try { this.frame(dt); } catch (e) { this.failed(e); }
    };
    this.raf = requestAnimationFrame(loop);
  }
  stop() { cancelAnimationFrame(this.raf); }

  /** a frame went wrong: noted in the journal (once per kind of error), the next one tries again */
  private errors = new Set<string>();
  private failed(e: unknown) {
    const msg = e instanceof Error ? `${e.name}: ${e.message} @ ${(e.stack ?? '').split(String.fromCharCode(10)).slice(1, 4).join(' | ')}` : String(e);
    if (this.errors.has(msg) || this.errors.size > 20) return;
    this.errors.add(msg);
    console.error('garden frame', e);
    diag.event('error', { msg: 'garden: ' + msg, view: `${this.W}x${this.H}`, canvas: `${this.canvas.width}x${this.canvas.height}`, biome: this.biome });
  }

  /** the koi: each heads for its goal, keeps off the banks, glides around the others */
  private swim(dt: number) {
    const v = this.view, W = this.W, H = this.H;
    const x0 = v.camX - W / 2, y0 = v.camY - H / 2;
    for (const f of this.fish) {
      const b = f.body;
      const m = 18 + b.length * 0.35; // bigger koi keep further from the banks
      const near = Math.hypot(f.tx - b.x, f.ty - b.y);
      if (f.rest > 0) f.rest -= dt;
      else if (near < Math.max(12, b.length * 0.5)) {
        // arrived: sometimes linger a little, then head somewhere new
        if (Math.random() < 0.45) f.rest = 1.5 + Math.random() * 3.5;
        this.pickGoal(f, m);
      }
      let dx = (f.tx - b.x) / (near || 1), dy = (f.ty - b.y) / (near || 1);
      const edge = (d: number) => d < m ? (1 - d / m) * 1.6 : 0;
      dx += edge(b.x - x0) - edge(x0 + W - b.x); dy += edge(b.y - y0) - edge(y0 + H - b.y);
      for (const o of this.fish) {
        if (o === f) continue;
        const ex = b.x - o.body.x, ey = b.y - o.body.y, d = Math.hypot(ex, ey);
        const R = 24 + (b.length + o.body.length) * 0.45;
        if (d < R && d > 0.1) { const k = (1 - d / R) * 1.4; dx += ex / d * k; dy += ey / d * k; }
        // the goal is taken by another koi: look elsewhere
        if (Math.hypot(f.tx - o.body.x, f.ty - o.body.y) < R * 0.6 && f.rest <= 0) this.pickGoal(f, m);
      }
      // the heading turns toward where it wants to go at a calm, steady rate
      const want = Math.atan2(dy, dx);
      let diff = want - f.dir;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      f.dir += Math.max(-1.1 * dt, Math.min(1.1 * dt, diff));
      // cruise, ease in near the goal, barely drift while lingering
      const slow = Math.min(1, near / (b.length * 1.5 + 8));
      const throttle = f.rest > 0 ? 0.08 : f.pace * (0.35 + 0.65 * slow);
      const max = 24 * (0.7 + b.length / BASE_LEN * 0.3);
      b.update(dt, Math.cos(f.dir) * throttle, Math.sin(f.dir) * throttle, max, this.time);
      // its marks on the water, exactly as in the open pond: the V wake, crests, foam, kisses
      swimDepth(this.surface, f, dt, this.time, f.seed);
      emitWake(this.surface, f, dt, b.speed / max);
    }
  }

  private frame(dt: number) {
    const env = this.env;
    if (!env) return;
    this.time += dt;
    this.causticT += dt;
    this.swim(dt);
    const c = this.ctx, v = this.view, pal = env.palette;
    const bodies = this.fish.map(f => f.body);
    const lead = bodies[0] ?? new KoiBody(v.camX, v.camY, 0, BASE_LEN);
    renderWorld(c, v, this, {
      env, time: this.time, dt, floorW: this.floorW, causticT: this.causticT,
      player: lead, others: bodies.slice(1),
      fauna: {
        // every koi here makes the frogs leap (each one turns the pad it swims under see-through)
        player: lead, koi: bodies, scare: bodies,
        plop: () => {}, startle: () => {}, swish: () => {},
        cutKoi: cc => { for (const { sprite: s } of this.fish) if (s.w) cc.drawImage(s.canvas, 0, 0, s.w, s.h, s.ox, s.oy, s.w, s.h); },
      },
      koi: ctx => {
        // eggs: a cluster of translucent amber pearls on the floor, glowing as they ripen
        if (this.eggs > 0) {
          const r = mulberry32(7);
          const ex = this.W * 0.2, ey = this.H * 0.26;
          for (let i = 0; i < 26; i++) {
            const a = r() * TAU, d = Math.sqrt(r()) * 9;
            const x = ex + Math.cos(a) * d * 1.4, y = ey + Math.sin(a) * d;
            const pulse = 0.7 + 0.3 * Math.sin(this.time * 2 + i);
            ctx.fillStyle = `rgba(255,${180 + this.eggs * 50 | 0},${110 + this.eggs * 60 | 0},${(0.55 + 0.3 * pulse).toFixed(2)})`;
            ctx.fillRect(Math.round(x), Math.round(y), 2, 2);
            ctx.fillStyle = 'rgba(255,255,240,0.8)';
            ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
          }
        }
        const look = { water: pal.water, depthTint: 0, light: 1, time: this.time };
        for (const f of this.fish) {
          look.depthTint = (0.05 + f.depth * 0.45) * (f.genome.glow ? 0.5 : 1);
          rasterizeKoi(f.sprite, f.body, f.genome, v, look);
        }
        for (const f of this.fish) {
          const s = f.sprite;
          if (!s.w) continue;
          const off = Math.max(1, Math.round(f.body.length * (0.05 + f.depth * 0.22)));
          ctx.drawImage(s.shadow, 0, 0, s.w, s.h, s.ox + off, s.oy + Math.round(off * 1.3), s.w, s.h);
        }
        for (const f of this.fish) {
          const s = f.sprite;
          if (s.w) ctx.drawImage(s.canvas, 0, 0, s.w, s.h, s.ox, s.oy, s.w, s.h);
        }
      },
      padHide: this.fish.map(f => ({ x: (f.body.x - v.camX) + v.w / 2, y: (f.body.y - v.camY) + v.h / 2, r: f.body.length * 0.3 })),
    });
  }
}

/**
 * The garden sheet: the pond, its two residents, and the nursery. Everything is built once and
 * then only changes state, so koi arriving or leaving, a tap, or the eggs button all animate
 * instead of snapping. New residents are chosen in the collection itself.
 */
export class Garden {
  modal = el('div', 'modal garden');
  private pond = new GardenPond();
  private slots = el('div', 'garden-slots');
  private slotEls: { b: HTMLElement; koi: HTMLElement; uid?: string; key?: string }[] = [];
  private nursery = el('div', 'garden-nursery');
  private msg = el('div', 'gn-msg gn-line dim');
  private needEl = el('div', 'gn-need gn-line dim');
  private breedBtn = el('button', 'pill gn-breed');
  private eggsEl = el('div', 'gn-eggs');
  private eggTime = el('b');
  private eggBar = el('i');
  /** the last koi born here, on the right of its parents */
  private child = el('div', 'gslot child');
  private childKoi = el('div', 'gs-koi');
  private lastUid?: string;
  private lastKey?: string;
  /** a koi's details open right here, over the garden (not in the collection) */
  private detail: KoiDetail;
  private timer = 0;
  /** the garden's look: any biome already discovered, chosen from a little menu in the header */
  private biomeBtn = el('button', 'gbiome');
  private biomeName = el('span');
  private biomeMenu = el('div', 'gb-menu');
  onClose?: () => void;

  constructor(parent: HTMLElement, private game: Game, private collection: Collection) {
    const sheet = el('div', 'sheet wide');
    const head = el('header');
    const close = cbtn(ICONS.close, 'sm', 'close');
    close.onclick = () => this.close();
    this.biomeBtn.append(this.biomeName, el('i', 'gb-chev', '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>'));
    this.biomeBtn.onclick = e => { e.stopPropagation(); this.toggleBiomes(); };
    const ttl = el('div', 'garden-title');
    ttl.append(tx('menu.garden', 'h2'), this.biomeBtn);
    head.append(ttl, close);
    // a tap anywhere else closes the menu
    this.modal.addEventListener('pointerdown', e => { if (!this.biomeMenu.contains(e.target as Node) && !this.biomeBtn.contains(e.target as Node)) this.toggleBiomes(false); });
    const body = el('div', 'body');
    for (let i = 0; i < GARDEN_SIZE; i++) this.slotEls.push(this.makeSlot());
    // nursery: three states stacked in one place, cross-fading (nothing appears or vanishes at once)
    this.breedBtn.append(tx('garden.breed'));
    this.breedBtn.onclick = () => this.lay();
    const line = el('div', 'gn-line');
    line.append(tx('garden.eggs'), document.createTextNode(' '), this.eggTime);
    const bar = el('div', 'gn-bar'); bar.appendChild(this.eggBar);
    this.eggsEl.append(line, bar);
    this.msg.append(tx('garden.empty'));
    this.nursery.append(this.msg, this.needEl, this.breedBtn, this.eggsEl);
    // the last born, on the right of the two parents, with its little label underneath
    this.child.append(this.childKoi, tx('garden.last', 'span', 'gs-tag'));
    this.child.hidden = true;
    this.slots.appendChild(this.child);
    this.detail = new KoiDetail(game);
    this.detail.onFav = () => this.sync();
    // the pond takes the room left by the cards and the nursery, at its own proportions: the whole
    // garden fits on the screen, without a scrollbar
    const wrap = el('div', 'gp-wrap');
    wrap.appendChild(this.pond.canvas);
    new ResizeObserver(() => this.fit()).observe(wrap);
    this.wrap = wrap;
    this.pond.onPick = uid => { sound.tap(2); this.showKoi(uid); };
    this.pond.env = game.env;
    diag.root('garden', this.pond);
    // a new language: the biome's name, the cards and the nursery follow at once
    onLang(() => { if (this.isOpen) { this.syncBiome(); this.sync(false); } });
    body.append(wrap, this.slots, this.nursery);
    sheet.append(head, body, this.biomeMenu, this.detail.el);
    this.modal.appendChild(sheet);
    this.modal.addEventListener('pointerdown', e => { if (e.target === this.modal) this.close(); });
    parent.appendChild(this.modal);
  }

  get isOpen() { return this.modal.classList.contains('on'); }
  private get data() { return (this.game.save.garden ??= { koi: [] }); }

  private wrap!: HTMLElement;
  /**
   * The pond fills its room, its art pixels as big as the open pond's when swimming with a grown
   * koi. The garden's parents are full-grown, and its framing never follows the koi the player swims
   * with: a young one (zoomed in) used to make the parents fill the whole garden.
   */
  private fit() {
    const k = this.game.cssAt(MAX_LEVEL), w = this.wrap.clientWidth, h = this.wrap.clientHeight;
    if (!w || !h) return;
    this.pond.size(Math.floor(w / k), Math.floor(h / k));
    this.pond.canvas.style.width = (this.pond.W * k) + 'px';
    this.pond.canvas.style.height = (this.pond.H * k) + 'px';
  }

  /** the biomes the player has found (the home garden always), in the game's order */
  private get found(): BiomeId[] {
    const seen = new Set(this.game.stats.biomes);
    return GARDEN_BIOMES.filter(b => b === 'garden' || seen.has(b));
  }

  private biomeLabel = (b: BiomeId) => t(('biome.' + b) as Key);

  /** shows the garden in its chosen biome (the home garden if that one isn't known) */
  private syncBiome() {
    const d = this.data, found = this.found;
    const b = (found.includes(d.biome as BiomeId) ? d.biome : 'garden') as BiomeId;
    this.pond.setBiome(b);
    this.biomeName.textContent = this.biomeLabel(b);
    this.biomeBtn.disabled = found.length < 2;
  }

  private toggleBiomes(on = !this.biomeMenu.classList.contains('on')) {
    if (on === this.biomeMenu.classList.contains('on')) return;
    if (on) {
      const cur = this.pond.biome;
      this.biomeMenu.replaceChildren(...this.found.map(b => {
        const it = el('button', 'gb-item' + (b === cur ? ' sel' : ''), this.biomeLabel(b));
        it.onclick = () => {
          this.toggleBiomes(false);
          if (b === this.pond.biome) return;
          sound.tap(4);
          this.data.biome = b;
          this.game.persist();
          this.syncBiome();
          this.pond.canvas.animate([{ opacity: 0.35, transform: 'scale(.985)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' });
        };
        return it;
      }));
      const hb = this.biomeBtn.getBoundingClientRect(), hs = this.modal.querySelector('.sheet')!.getBoundingClientRect();
      this.biomeMenu.style.left = Math.round(hb.left - hs.left) + 'px';
      this.biomeMenu.style.top = Math.round(hb.bottom - hs.top + 6) + 'px';
      sound.tap(2);
    }
    this.biomeMenu.classList.toggle('on', on);
    this.biomeBtn.classList.toggle('open', on);
  }

  open() {
    this.fit();
    this.syncBiome();
    this.sync(false);
    this.pond.start();
    this.modal.classList.add('on');
    sound.menu(true);
    this.timer = window.setInterval(() => this.updateNursery(), 500);
  }
  close() {
    if (!this.isOpen) return;
    if (this.collection.isOpen) this.collection.close();
    this.detail.close();
    this.toggleBiomes(false);
    this.modal.classList.remove('on');
    this.pond.stop();
    clearInterval(this.timer);
    sound.menu(false);
    this.onClose?.();
  }

  private makeSlot() {
    const b = el('div', 'gslot');
    const add = el('button', 'gs-add', ICONS.plus);
    add.onclick = () => { sound.tap(2); this.openPicker(); };
    const koi = el('div', 'gs-koi');
    b.append(add, koi);
    this.slots.appendChild(b);
    return { b, koi };
  }

  /**
   * A koi's card in the garden: the collection's own card (portrait, rarity, level, favourite,
   * "swimming"); a tap opens its details here. `remove`: the parents' little × to send them back.
   */
  private card(uid: string, remove: boolean): HTMLElement {
    const o = findKoi(this.game.save, uid)!;
    const c = koiCard(this.game, o, () => this.showKoi(uid), () => this.sync());
    const cv = el('canvas');
    cv.width = cv.height = Math.max(64, Math.round(110 * (window.devicePixelRatio || 1) / 2));
    stillPortrait(cv, genomeOf(speciesById(uid)));
    cv.classList.add('in');
    c.prepend(cv);
    if (!remove) return c;
    const x = el('button', 'gx', '×');
    x.setAttribute('aria-label', t('menu.close'));
    x.onclick = e => { e.stopPropagation(); sound.tap(1); this.remove(uid); };
    const w = el('div', 'gs-card');
    w.append(c, x);
    return w;
  }

  /** what a card shows, in which language (a new card is made only when this changes) */
  private cardKey(uid: string) {
    const o = findKoi(this.game.save, uid);
    return o ? `${uid}|${o.level}|${o.fav ? 1 : 0}|${this.game.save.active === uid ? 1 : 0}|${getLang()}` : uid;
  }

  private showKoi(uid: string) {
    const o = findKoi(this.game.save, uid);
    if (!o) return;
    this.detail.show(o, swimAction(this.game, o, () => { this.detail.close(); this.sync(); }));
  }

  /** puts the slots, the pond and the nursery in step with the save (animating what changed) */
  private sync(animate = true) {
    const d = this.data;
    d.koi = d.koi.filter(uid => !!findKoi(this.game.save, uid)).slice(0, GARDEN_SIZE);
    this.slotEls.forEach((s, i) => {
      const uid = d.koi[i];
      const key = uid ? this.cardKey(uid) : undefined;
      if (key !== s.key) { s.key = key; s.koi.replaceChildren(...(uid ? [this.card(uid, true)] : [])); }
      if (uid === s.uid) return;
      s.uid = uid;
      const b = s.b;
      b.classList.toggle('full', !!uid);
      b.classList.toggle('still', !animate);
      if (!animate) requestAnimationFrame(() => requestAnimationFrame(() => b.classList.remove('still')));
    });
    this.updateNursery();
    this.syncLast(animate);
    this.syncPond();
  }

  /** the pond: the two residents and, once hatched, their last born, each at its own level */
  private syncPond() {
    const d = this.data, save = this.game.save;
    const uids = [...d.koi];
    if (this.lastUid && !uids.includes(this.lastUid)) uids.push(this.lastUid);
    this.pond.setFish(uids.map(uid => ({ uid, level: findKoi(save, uid)?.level ?? 1 })));
  }

  /**
   * The last born, from the garden's own record (saves before v1.24 fall back on the newest bred
   * koi), on the right of its parents; it pops in when it hatches while the garden is open.
   */
  private syncLast(animate: boolean) {
    const save = this.game.save, d = this.data;
    if (!d.last && save.bred) { const ids = Object.keys(save.bred); d.last = ids[ids.length - 1]; }
    const uid = d.last && findKoi(save, d.last) ? d.last : undefined;
    const key = uid ? this.cardKey(uid) : undefined;
    if (key === this.lastKey) return;
    const isNew = uid !== this.lastUid;
    this.lastUid = uid; this.lastKey = key;
    const b = this.child;
    if (!uid) { b.hidden = true; this.childKoi.replaceChildren(); return; }
    this.childKoi.replaceChildren(this.card(uid, false));
    const was = b.hidden;
    b.hidden = false;
    if (animate && isNew) b.animate(was
      ? [{ opacity: 0, transform: 'translateX(-14px) scale(.8)' }, { opacity: 1, transform: 'translateX(2px) scale(1.05)', offset: 0.6 }, { opacity: 1, transform: 'none' }]
      : [{ transform: 'scale(1)' }, { transform: 'scale(.92)', offset: 0.3 }, { transform: 'scale(1.06)', offset: 0.65 }, { transform: 'scale(1)' }],
      { duration: 560, easing: 'cubic-bezier(.34,1.56,.64,1)' });
  }

  private remove(uid: string) {
    const d = this.data;
    d.koi = d.koi.filter(k => k !== uid);
    this.game.persist();
    this.sync();
  }

  /** the nursery: two koi in the garden can lay eggs, then watch them ripen */
  private updateNursery() {
    const d = this.data;
    if (d.last !== this.lastUid) { this.syncLast(true); this.syncPond(); } // hatched while the garden is open
    const left = !d.eggs ? 0 : Math.max(0, Math.ceil(d.eggs.due ? (d.eggs.due - Date.now()) / 1000 : d.eggs.at - this.game.save.playTime));
    this.pond.eggs = d.eggs ? Math.max(0.01, Math.min(1, 1 - left / (d.eggs.due ? HATCH_TIME : 180))) : 0;
    const adults = d.koi.length >= 2 && d.koi.every(uid => (findKoi(this.game.save, uid)?.level ?? 0) >= MAX_LEVEL);
    const state = d.eggs ? 'eggs' : d.koi.length < 2 ? 'msg' : adults ? 'breed' : 'need';
    if (state === 'need') this.needEl.textContent = t('garden.need');
    this.nursery.dataset.state = state;
    this.breedBtn.disabled = state !== 'breed';
    if (d.eggs) {
      const m = Math.floor(left / 60), s = String(left % 60).padStart(2, '0');
      this.eggTime.textContent = `${m}:${s}`;
      this.eggBar.style.transform = `scaleX(${this.pond.eggs.toFixed(3)})`;
    }
  }

  private lay() {
    const d = this.data;
    if (d.koi.length < 2 || d.eggs || d.koi.some(uid => (findKoi(this.game.save, uid)?.level ?? 0) < MAX_LEVEL)) return;
    const pair: [string, string] = [d.koi[0], d.koi[1]];
    d.eggs = { pair, at: 0, due: Date.now() + HATCH_TIME * 1000, seed: Math.floor(Math.random() * 4294967295), luck: this.game.breedLuck(pair) };
    sound.chime(true);
    this.game.persist();
    this.updateNursery();
  }

  /** a new resident is chosen in the collection (same tabs, details and skills), above the garden */
  private openPicker() {
    const d = this.data;
    if (d.koi.length >= GARDEN_SIZE) return;
    this.collection.pick(d.koi, uid => {
      if (d.koi.length >= GARDEN_SIZE || d.koi.includes(uid)) return;
      d.koi.push(uid);
      sound.tap(4);
      this.game.persist();
      this.sync();
    });
  }
}
