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
import { cbtn, el, ICONS, tx } from './dom';
import { KoiDetail, koiCard, swimAction } from './koicard';
import { biomeBed, GARDEN_BIOMES, SCALE, spotOf } from './gardenbiome';
import { BiomeDecor } from '../game/world/decor';
import { LilyPads, type Surface } from '../game/world/surface';
import type { Environment } from '../game/world/environment';
import type { BiomeId } from '../game/world/biomes';
import type { Key } from '../i18n';
import { aspectFor, MAX_LEVEL, sizeFactor } from '../game/progression';
import { t } from '../i18n';

export const GARDEN_SIZE = 2;
/** how long eggs take to hatch, in seconds (by the clock: they ripen even with the game closed) */
export const HATCH_TIME = 3600;

/**
 * A koi of the garden. It swims from place to place: picks a spot of the pond (away from the banks
 * and the others), glides there at its own pace, sometimes lingers a while, then picks another.
 * `dir` is the heading it aims for, turned toward its goal at a calm rate (no endless circling).
 */
interface Resident {
  uid: string; level: number; body: KoiBody; genome: KoiGenome; sprite: KoiSprite;
  tx: number; ty: number; dir: number; pace: number; rest: number;
}
/** a koi's length in the garden pond, before its level (a level-10 koi is 2.5 times longer) */
const POND_LEN = 24;

/**
 * A little living pond of your own: the koi you place there swim in it, and two of them can raise
 * a young koi (their eggs hatch an hour later, wherever you are).
 */
class GardenPond {
  W = 320; H = 198;
  canvas = el('canvas', 'garden-pond');
  /** a koi in the pond was tapped */
  onPick?: (uid: string) => void;
  /**
   * The biome's own scenery, as in the open pond and drawn by the same code: kelp that bends as
   * the koi swim through, cherry and mangrove crowns, winter ice, lily pads and lotus, petals
   * drifting down, crystal and lantern glows. `env`: the pond's season, light and weather.
   */
  env?: Environment;
  private decor = new BiomeDecor();
  private lilies = new LilyPads();
  /** petals and leaves landing on the garden's water just settle (no surface to float on here) */
  private still = { wind: { x: 0, y: 0 }, addFloater() { /* none */ } } as unknown as Surface;
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private fish: Resident[] = [];
  private raf = 0;
  private last = 0;
  private time = 0;
  eggs = 0;      // 0: none, else incubation progress 0..1

  constructor() {
    this.canvas.width = this.W; this.canvas.height = this.H;
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.imageSmoothingEnabled = false;
    this.bg = this.makeBg();
    // tapping a koi opens it; the cursor says which ones can be tapped
    this.canvas.addEventListener('click', e => { const f = this.hit(e); if (f) this.onPick?.(f.uid); });
    this.canvas.addEventListener('pointermove', e => { this.canvas.style.cursor = this.hit(e) ? 'pointer' : ''; });
  }

  /** turns the pond upright on tall screens (phones), lying on wide ones; the koi stay inside */
  setShape(tall: boolean) {
    const W = tall ? 198 : 320, H = tall ? 320 : 198;
    if (W === this.W) return;
    const sx = W / this.W, sy = H / this.H;
    this.W = W; this.H = H;
    this.canvas.width = W; this.canvas.height = H;
    this.ctx.imageSmoothingEnabled = false;
    this.bg.width = this.bg.height = 0;
    this.bg = this.makeBg();
    for (const f of this.fish) { f.body.place(f.body.x * sx, f.body.y * sy); f.tx *= sx; f.ty *= sy; }
  }

  /** the koi under the pointer (generous: a finger is wide), or none */
  private hit(e: MouseEvent): Resident | undefined {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width) return;
    const x = (e.clientX - r.left) * this.W / r.width, y = (e.clientY - r.top) * this.H / r.height;
    let best: Resident | undefined, bd = Infinity;
    for (const f of this.fish) {
      const b = f.body, reach = Math.max(9, b.length * 0.22);
      for (let i = 0; i < b.px.length; i++) {
        const d = Math.hypot(b.px[i] - x, b.py[i] - y);
        if (d < reach && d < bd) { bd = d; best = f; }
      }
    }
    return best;
  }

  /** the biome the garden looks like (its bed and water come from the real pond) */
  biome: BiomeId = 'garden';
  setBiome(b: BiomeId) {
    if (b === this.biome) return;
    this.biome = b;
    this.decor = new BiomeDecor(); // its caches belong to the old place
    this.lilies = new LilyPads();
    this.bg.width = this.bg.height = 0;
    this.bg = this.makeBg();
  }

  /** the pond's bed: a spot of the chosen biome, and lily pads where that biome has them */
  private makeBg(): HTMLCanvasElement {
    const cv = biomeBed(this.biome, this.W, this.H);
    return cv;
  }

  /** the koi swimming here, each at its own level's size (they grow up in the garden too) */
  setFish(list: { uid: string; level: number }[]) {
    const keep = new Map(this.fish.map(f => [f.uid, f]));
    this.fish = list.map(({ uid, level }, i) => {
      const old = keep.get(uid);
      const g = old?.genome ?? genomeOf(speciesById(uid));
      const len = POND_LEN * sizeFactor(level) * (g.scale ?? 1);
      if (old) {
        if (old.level !== level) { old.level = level; old.body.setLength(len); old.body.aspect = aspectFor(sizeFactor(level)); }
        return old;
      }
      // spread across the pond (left, right, then the middle), so they start well apart
      const side = [0.26, 0.74, 0.5][i % 3];
      const body = new KoiBody(this.W * (side + (Math.random() - 0.5) * 0.08), this.H * (0.35 + 0.3 * Math.random()), Math.random() * TAU, len);
      body.aspect = aspectFor(sizeFactor(level));
      const f: Resident = { uid, level, body, genome: g, sprite: new KoiSprite('garden'), tx: body.x, ty: body.y, dir: body.heading, pace: 0.6, rest: 0 };
      return f;
    });
  }

  /** a new spot to swim to: inside the banks, a fair way off, not where another koi is */
  private pickGoal(f: Resident, m: number) {
    const b = f.body;
    let best = { x: b.x, y: b.y }, score = -Infinity;
    for (let i = 0; i < 8; i++) {
      const x = m + Math.random() * (this.W - 2 * m), y = m + Math.random() * (this.H - 2 * m);
      const far = Math.hypot(x - b.x, y - b.y);
      let crowd = Infinity;
      for (const o of this.fish) if (o !== f) crowd = Math.min(crowd, Math.hypot(x - o.body.x, y - o.body.y), Math.hypot(x - o.tx, y - o.ty));
      // somewhere a fair way off, rather ahead than behind, away from the others
      const ahead = Math.cos(Math.atan2(y - b.y, x - b.x) - b.heading);
      const sc = Math.min(far, Math.min(this.W, this.H) * 0.6) + Math.min(crowd, 80) * 0.8 + ahead * 25;
      if (sc > score) { score = sc; best = { x, y }; }
    }
    f.tx = best.x; f.ty = best.y;
    f.pace = 0.5 + Math.random() * 0.4;
  }

  start() {
    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.frame(dt);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }
  stop() { cancelAnimationFrame(this.raf); }

  private frame(dt: number) {
    this.time += dt;
    const c = this.ctx, W = this.W, H = this.H;
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.drawImage(this.bg, 0, 0);
    // eggs: a cluster of translucent amber pearls by the lily pads, glowing as they ripen
    if (this.eggs > 0) {
      const r = mulberry32(7);
      for (let i = 0; i < 26; i++) {
        const a = r() * TAU, d = Math.sqrt(r()) * 8;
        const x = this.W * 0.2 + Math.cos(a) * d * 1.4, y = this.H * 0.24 + Math.sin(a) * d;
        const pulse = 0.7 + 0.3 * Math.sin(this.time * 2 + i);
        c.fillStyle = `rgba(255,${180 + this.eggs * 50 | 0},${110 + this.eggs * 60 | 0},${(0.55 + 0.3 * pulse).toFixed(2)})`;
        c.fillRect(Math.round(x), Math.round(y), 2, 2);
        c.fillStyle = 'rgba(255,255,240,0.8)';
        c.fillRect(Math.round(x), Math.round(y), 1, 1);
      }
    }
    // the biome's scenery on the floor (the real place, seen at the garden's scale), the kelp bent
    // by the garden koi brushing through it
    const env = this.env;
    const at = spotOf(this.biome, Math.hypot(W, H) * SCALE / 2);
    const wv: View = { camX: at.x, camY: at.y, ppu: 1 / SCALE, w: W, h: H, zoom: 1 };
    if (env) {
      const push = this.decor.pushers;
      push.length = 0;
      for (const f of this.fish) {
        const b = f.body, vx = Math.cos(b.heading) * b.speed * SCALE, vy = Math.sin(b.heading) * b.speed * SCALE;
        for (const i of [0, 4, 8, 12]) push.push({ x: at.x + (b.px[i] - W / 2) * SCALE, y: at.y + (b.py[i] - H / 2) * SCALE, r: b.length * SCALE * (i === 12 ? 0.07 : 0.12), vx, vy });
      }
      this.decor.drawFloor(c, wv, env, this.time);
    }
    // the koi: wander, keep off the banks, glide around each other
    const view: View = { camX: W / 2, camY: H / 2, ppu: 1, w: W, h: H, zoom: 1 };
    const look = { water: [70, 120, 112] as [number, number, number], depthTint: 0.12, light: 1, time: this.time };
    for (const f of this.fish) {
      const b = f.body;
      const m = 18 + b.length * 0.35; // bigger koi keep further from the banks
      const near = Math.hypot(f.tx - b.x, f.ty - b.y);
      if (f.rest > 0) f.rest -= dt;
      else if (near < Math.max(10, b.length * 0.5)) {
        // arrived: sometimes linger a little, then head somewhere new
        if (Math.random() < 0.45) f.rest = 1.5 + Math.random() * 3.5;
        this.pickGoal(f, m);
      }
      // steer toward the goal, away from the banks and from the others (gently, from a distance)
      let dx = (f.tx - b.x) / (near || 1), dy = (f.ty - b.y) / (near || 1);
      const edge = (d: number) => d < m ? (1 - d / m) * 1.6 : 0;
      dx += edge(b.x) - edge(W - b.x); dy += edge(b.y) - edge(H - b.y);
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
      b.update(dt, Math.cos(f.dir) * throttle, Math.sin(f.dir) * throttle, 16 * (0.7 + b.length / POND_LEN * 0.3), this.time);
      rasterizeKoi(f.sprite, b, f.genome, view, look);
    }
    for (const f of this.fish) {
      const s = f.sprite;
      if (!s.w) continue;
      c.globalAlpha = 0.9;
      const off = Math.max(3, Math.round(f.body.length * 0.06));
      c.drawImage(s.shadow, 0, 0, s.w, s.h, s.ox + off, s.oy + Math.round(off * 1.3), s.w, s.h);
    }
    c.globalAlpha = 1;
    for (const f of this.fish) {
      const s = f.sprite;
      if (s.w) c.drawImage(s.canvas, 0, 0, s.w, s.h, s.ox, s.oy, s.w, s.h);
    }
    // over the koi: kelp at the surface, crowns' shadows, ice; then the pads, petals and glows
    if (env) {
      this.decor.drawHigh(c, wv, env, this.time);
      this.lilies.draw(c, wv, env, this.time, dt, []);
      this.decor.drawAir(c, wv, env, this.time, dt, this.still);
      this.decor.drawGlow(c, wv, env, this.time, dt);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
    }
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
    new ResizeObserver(() => {
      const w = wrap.clientWidth, h = wrap.clientHeight;
      this.pond.setShape(h > w * 1.1);
      const k = this.pond.W / this.pond.H;
      const cw = Math.min(w, h * k);
      this.pond.canvas.style.width = Math.floor(cw) + 'px';
      this.pond.canvas.style.height = Math.floor(cw / k) + 'px';
    }).observe(wrap);
    this.pond.onPick = uid => { sound.tap(2); this.showKoi(uid); };
    this.pond.env = game.env;
    body.append(wrap, this.slots, this.nursery);
    sheet.append(head, body, this.biomeMenu, this.detail.el);
    this.modal.appendChild(sheet);
    this.modal.addEventListener('pointerdown', e => { if (e.target === this.modal) this.close(); });
    parent.appendChild(this.modal);
  }

  get isOpen() { return this.modal.classList.contains('on'); }
  private get data() { return (this.game.save.garden ??= { koi: [] }); }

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

  /** what a card shows (a new card is made only when this changes) */
  private cardKey(uid: string) {
    const o = findKoi(this.game.save, uid);
    return o ? `${uid}|${o.level}|${o.fav ? 1 : 0}|${this.game.save.active === uid ? 1 : 0}` : uid;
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
