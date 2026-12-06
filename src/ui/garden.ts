import { sound } from '../audio/sound';
import { mulberry32, TAU } from '../core/math';
import type { Game } from '../game/game';
import { renderPortrait } from '../game/game';
import { KoiBody } from '../game/koi/body';
import { genomeOf, rarityName, setRarityVars, speciesById } from '../game/koi/catalog';
import type { KoiGenome } from '../game/koi/genome';
import { KoiSprite, rasterizeKoi, type View } from '../game/koi/render';
import { noiseTile } from '../game/world/pond';
import { onLang, t } from '../i18n';
import { cbtn, el, ICONS, tx } from './dom';

export const GARDEN_SIZE = 6;
/** how long eggs take to hatch, in seconds (by the clock: they ripen even with the game closed) */
export const HATCH_TIME = 3600;

interface Resident { uid: string; body: KoiBody; genome: KoiGenome; sprite: KoiSprite; wander: number; seed: number }

/**
 * A little living pond of your own: the koi you place there swim in it, and two of them can raise
 * a young koi (their eggs hatch an hour later, wherever you are).
 */
class GardenPond {
  readonly W = 200; readonly H = 124;
  canvas = el('canvas', 'garden-pond');
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private caustic = noiseTile(64, 77, 4, [236, 250, 244], 0.55, 0.72);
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
  }

  /** the pond's bed and banks: soft green water over pebbles, mossy stones, a few lily pads */
  private makeBg(): HTMLCanvasElement {
    const cv = document.createElement('canvas');
    cv.width = this.W; cv.height = this.H;
    const c = cv.getContext('2d')!;
    const img = c.createImageData(this.W, this.H);
    const r = mulberry32(2024);
    const stones = Array.from({ length: 9 }, () => ({ x: r() * this.W, y: r() * this.H, rr: 4 + r() * 7 }));
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const i = (y * this.W + x) * 4;
      const e = Math.min(x, y, this.W - 1 - x, this.H - 1 - y);          // distance to the bank
      let l = 0.9 + 0.12 * Math.sin(x * 0.11 + y * 0.07) * Math.cos(y * 0.13 - x * 0.05);
      let R = 88, G = 132, B = 116;
      for (const s of stones) {
        const d = Math.hypot(x - s.x, (y - s.y) * 1.2);
        if (d < s.rr) { R = 110; G = 118; B = 112; l = 0.85 + (d < s.rr * 0.5 ? 0.15 : 0) - ((x - s.x) + (y - s.y)) / s.rr * 0.06; }
        else if (d < s.rr + 2) l *= 0.85;
      }
      if (e < 6) { const k = 1 - e / 6; R = R + (70 - R) * k; G = G + (92 - G) * k; B = B + (64 - B) * k; l *= 1 - k * 0.25; }  // mossy bank
      if (((x * 7 + y * 13) % 17) === 0) l *= 0.94;
      img.data[i] = R * l; img.data[i + 1] = G * l; img.data[i + 2] = B * l; img.data[i + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    // lily pads in two corners
    for (const [px, py, pr] of [[22, 22, 9], [34, 16, 6], [178, 104, 10], [164, 112, 6]] as const) {
      c.fillStyle = '#2f6a3a'; c.beginPath(); c.arc(px + 1, py + 2, pr, 0, TAU); c.fill();
      c.fillStyle = '#5fae58'; c.beginPath(); c.moveTo(px, py); c.arc(px, py, pr, 0.3, TAU - 0.1); c.closePath(); c.fill();
    }
    c.fillStyle = '#ff8fb8'; c.fillRect(176, 102, 3, 3);
    return cv;
  }

  setFish(uids: string[]) {
    const keep = new Map(this.fish.map(f => [f.uid, f]));
    this.fish = uids.map((uid, i) => {
      const old = keep.get(uid);
      if (old) return old;
      const g = genomeOf(speciesById(uid));
      const body = new KoiBody(this.W * (0.25 + 0.5 * Math.random()), this.H * (0.3 + 0.4 * Math.random()), Math.random() * TAU, 30 * (g.scale ?? 1));
      return { uid, body, genome: g, sprite: new KoiSprite(), wander: Math.random() * TAU, seed: i * 31.7 + Math.random() * 100 };
    });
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
    // light dancing on the bed
    const T = 128, ox = (this.time * 4) % T, oy = (this.time * 1.6) % T;
    c.globalAlpha = 0.2;
    c.globalCompositeOperation = 'screen';
    for (let y = -T + oy; y < H; y += T) for (let x = -T + ox; x < W; x += T) c.drawImage(this.caustic, Math.round(x), Math.round(y), T, T);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    // eggs: a cluster of translucent amber pearls by the lily pads, glowing as they ripen
    if (this.eggs > 0) {
      const r = mulberry32(7);
      for (let i = 0; i < 26; i++) {
        const a = r() * TAU, d = Math.sqrt(r()) * 8;
        const x = 40 + Math.cos(a) * d * 1.4, y = 30 + Math.sin(a) * d;
        const pulse = 0.7 + 0.3 * Math.sin(this.time * 2 + i);
        c.fillStyle = `rgba(255,${180 + this.eggs * 50 | 0},${110 + this.eggs * 60 | 0},${(0.55 + 0.3 * pulse).toFixed(2)})`;
        c.fillRect(Math.round(x), Math.round(y), 2, 2);
        c.fillStyle = 'rgba(255,255,240,0.8)';
        c.fillRect(Math.round(x), Math.round(y), 1, 1);
      }
    }
    // the koi: wander, keep off the banks, glide around each other
    const view: View = { camX: W / 2, camY: H / 2, ppu: 1, w: W, h: H, zoom: 1 };
    const look = { water: [70, 120, 112] as [number, number, number], depthTint: 0.12, light: 1, time: this.time };
    for (const f of this.fish) {
      const b = f.body;
      f.wander += (Math.sin(this.time * 0.3 + f.seed) * 0.8 + Math.sin(this.time * 0.11 + f.seed * 2) * 0.6) * dt;
      let dx = Math.cos(f.wander), dy = Math.sin(f.wander);
      const m = 22;
      if (b.x < m) dx += (m - b.x) / m * 2; if (b.x > W - m) dx -= (b.x - W + m) / m * 2;
      if (b.y < m) dy += (m - b.y) / m * 2; if (b.y > H - m) dy -= (b.y - H + m) / m * 2;
      for (const o of this.fish) {
        if (o === f) continue;
        const ex = b.x - o.body.x, ey = b.y - o.body.y, d = Math.hypot(ex, ey);
        if (d < 18 && d > 0.1) { dx += ex / d * 0.8; dy += ey / d * 0.8; }
      }
      f.wander = Math.atan2(dy, dx);
      b.update(dt, dx * 0.45, dy * 0.45, 16, this.time);
      rasterizeKoi(f.sprite, b, f.genome, view, look);
    }
    for (const f of this.fish) {
      const s = f.sprite;
      if (!s.w) continue;
      c.globalAlpha = 0.9;
      c.drawImage(s.shadow, 0, 0, s.w, s.h, s.ox + 3, s.oy + 4, s.w, s.h);
    }
    c.globalAlpha = 1;
    for (const f of this.fish) {
      const s = f.sprite;
      if (s.w) c.drawImage(s.canvas, 0, 0, s.w, s.h, s.ox, s.oy, s.w, s.h);
    }
    // water: a soft veil and a vignette
    c.fillStyle = 'rgba(64,140,140,0.16)';
    c.fillRect(0, 0, W, H);
  }
}

/** The garden sheet: the pond, its residents, and the nursery. */
export class Garden {
  modal = el('div', 'modal garden');
  private pond = new GardenPond();
  private slots = el('div', 'garden-slots');
  private nursery = el('div', 'garden-nursery');
  private picker = el('div', 'garden-picker');
  private pick: string[] = [];
  private timer = 0;
  onClose?: () => void;

  constructor(parent: HTMLElement, private game: Game) {
    const sheet = el('div', 'sheet wide');
    const head = el('header');
    const close = cbtn(ICONS.close, 'sm', 'close');
    close.onclick = () => this.close();
    head.append(tx('menu.garden', 'h2'), close);
    const body = el('div', 'body');
    const hint = tx('garden.hint', 'p', 'garden-hint');
    body.append(this.pond.canvas, this.slots, hint, this.nursery);
    sheet.append(head, body, this.picker);
    this.modal.appendChild(sheet);
    this.modal.addEventListener('pointerdown', e => { if (e.target === this.modal) this.close(); });
    parent.appendChild(this.modal);
    onLang(() => { if (this.isOpen) this.build(); });
  }

  get isOpen() { return this.modal.classList.contains('on'); }
  private get data() { return (this.game.save.garden ??= { koi: [] }); }

  open() {
    this.pick = [];
    this.build();
    this.pond.start();
    this.modal.classList.add('on');
    sound.menu(true);
    this.timer = window.setInterval(() => this.updateNursery(), 500);
  }
  close() {
    if (!this.isOpen) return;
    this.modal.classList.remove('on');
    this.picker.classList.remove('on');
    this.pond.stop();
    clearInterval(this.timer);
    sound.menu(false);
    this.onClose?.();
  }

  private build() {
    const d = this.data;
    d.koi = d.koi.filter(uid => this.game.save.koi.some(k => k.uid === uid));
    this.pond.setFish(d.koi);
    this.slots.innerHTML = '';
    for (let i = 0; i < GARDEN_SIZE; i++) {
      const uid = d.koi[i];
      const slot = el('button', 'gslot');
      if (!uid) {
        slot.classList.add('empty');
        slot.innerHTML = ICONS.plus;
        slot.onclick = () => { sound.tap(2); this.openPicker(); };
      } else {
        const s = speciesById(uid);
        setRarityVars(slot, s.rarity);
        slot.dataset.rarity = String(s.rarity);
        const cv = el('canvas');
        cv.width = cv.height = 64;
        renderPortrait(cv, genomeOf(s));
        const x = el('i', 'gx', '×');
        x.onclick = e => { e.stopPropagation(); sound.tap(1); this.remove(uid); };
        slot.append(cv, x);
        slot.title = rarityName(s.rarity);
        if (this.pick.includes(uid)) slot.classList.add('sel');
        slot.onclick = () => this.toggle(uid);
      }
      this.slots.appendChild(slot);
    }
    this.updateNursery();
  }

  private toggle(uid: string) {
    if (this.data.eggs) return;
    const i = this.pick.indexOf(uid);
    if (i >= 0) this.pick.splice(i, 1);
    else { this.pick.push(uid); if (this.pick.length > 2) this.pick.shift(); }
    sound.tap(this.pick.length ? 3 : 1);
    this.build();
  }

  private remove(uid: string) {
    const d = this.data;
    d.koi = d.koi.filter(k => k !== uid);
    this.pick = this.pick.filter(k => k !== uid);
    this.game.persist();
    this.build();
  }

  /** the nursery: pick two koi, lay eggs, watch them ripen */
  private updateNursery() {
    const d = this.data;
    const left = !d.eggs ? 0 : Math.max(0, Math.ceil(d.eggs.due ? (d.eggs.due - Date.now()) / 1000 : d.eggs.at - this.game.save.playTime));
    this.pond.eggs = d.eggs ? Math.max(0.01, Math.min(1, 1 - left / (d.eggs.due ? HATCH_TIME : 180))) : 0;
    if (d.eggs) {
      const m = Math.floor(left / 60), s = String(left % 60).padStart(2, '0');
      const pct = Math.round(this.pond.eggs * 100);
      this.nursery.innerHTML = `<div class="gn-line">${t('garden.eggs')} <b>${m}:${s}</b></div><div class="gn-bar"><i style="transform:scaleX(${(pct / 100).toFixed(3)})"></i></div>`;
      return;
    }
    if (this.pick.length === 2) {
      this.nursery.innerHTML = '';
      const b = el('button', 'pill gn-breed', `${t('garden.breed')}`);
      b.onclick = () => this.lay();
      this.nursery.append(b);
    } else this.nursery.innerHTML = `<div class="gn-line dim">${t(d.koi.length < 2 ? 'garden.empty' : 'garden.choose')}</div>`;
  }

  private lay() {
    const d = this.data;
    if (this.pick.length !== 2 || d.eggs) return;
    const pair: [string, string] = [this.pick[0], this.pick[1]];
    d.eggs = { pair, at: 0, due: Date.now() + HATCH_TIME * 1000, seed: Math.floor(Math.random() * 4294967295), luck: this.game.breedLuck(pair) };
    this.pick = [];
    sound.chime(true);
    this.game.persist();
    this.build();
  }

  // ---------------------------------------------------------------- picker
  private openPicker() {
    const d = this.data;
    if (d.koi.length >= GARDEN_SIZE) return;
    this.picker.innerHTML = '';
    const head = el('div', 'gp-head');
    const back = cbtn(ICONS.left, 'sm', 'back');
    back.onclick = () => { sound.tap(1); this.picker.classList.remove('on'); };
    head.append(back, tx('garden.pick', 'h3'));
    const grid = el('div', 'gp-grid');
    const list = this.game.save.koi.filter(k => !d.koi.includes(k.uid))
      .sort((a, b) => speciesById(b.uid).rarity - speciesById(a.uid).rarity || b.level - a.level);
    const io = new IntersectionObserver(entries => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const cv = en.target as HTMLCanvasElement;
        io.unobserve(cv);
        renderPortrait(cv, genomeOf(speciesById(cv.dataset.id!)));
      }
    }, { root: grid, rootMargin: '120px' });
    for (const k of list) {
      const s = speciesById(k.uid);
      const card = el('button', 'gp-card');
      setRarityVars(card, s.rarity);
      card.dataset.rarity = String(s.rarity);
      const cv = el('canvas');
      cv.width = cv.height = 64;
      cv.dataset.id = k.uid;
      card.append(cv, el('span', 'gp-r', rarityName(s.rarity)));
      card.onclick = () => {
        if (d.koi.length >= GARDEN_SIZE) return;
        d.koi.push(k.uid);
        sound.tap(4);
        this.game.persist();
        this.picker.classList.remove('on');
        this.build();
      };
      grid.appendChild(card);
      io.observe(cv);
    }
    this.picker.append(head, grid);
    this.picker.classList.add('on');
  }
}
