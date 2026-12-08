import { sound } from '../audio/sound';
import { EFFECT_BY_ID, effectDesc, effectName, effectsOf } from '../game/effects';
import { renderPortrait, stillPortrait, type Game } from '../game/game';
import { genomeOf, RARITIES, setRarityVars, rarityName, speciesById, type Species } from '../game/koi/catalog';
import { expToNext } from '../game/progression';
import type { OwnedKoi } from '../save/save';
import { onLang, t, type Key } from '../i18n';
import { cbtn, el, ICONS, tx } from './dom';

type Sort = 'recent' | 'rarity' | 'level';
const SORTS: Sort[] = ['recent', 'rarity', 'level'];
/** rows built beyond each edge of the visible part of the grid */
const OVERSCAN = 2;
const STAR = '<svg viewBox="0 0 24 24" class="ico"><path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/></svg>';

/** Collection of befriended koi (unlimited): favourites, rarity filters, sorting, detail sheet. */
export class Collection {
  modal = el('div', 'modal coll');
  private grid = el('div', 'coll-grid');
  private tabs = el('div', 'coll-tabs');
  private detail = el('div', 'coll-detail');
  private count = el('div', 'coll-count');
  private filter: number | 'fav' | -1 = -1;
  private sort: Sort = 'recent';
  private list: OwnedKoi[] = [];
  /**
   * Only the cards in view (and a couple of rows around) exist: the grid is padded above and below
   * to the full height of the list, so the scrollbar is right from the start, and cards are reused
   * as you scroll. Building every card as you scrolled kept thousands of portraits alive (hundreds
   * of megabytes) and slowed the whole game down, even after the collection was closed.
   */
  private body!: HTMLElement;
  private cards = new Map<string, HTMLElement>();
  private range = [-1, -1];
  private cols = 1;
  private rowH = 100;
  private releaseT = 0;
  private io: IntersectionObserver;
  /** when choosing a koi for the garden: who is left out, and what to do with the one chosen */
  private picking?: { exclude: string[]; done: (uid: string) => void };
  onClose?: () => void;

  constructor(parent: HTMLElement, private game: Game) {
    const sheet = el('div', 'sheet wide coll');
    const head = el('header');
    const close = cbtn(ICONS.close, 'sm', 'close');
    close.onclick = () => this.close();
    const ttl = el('div', 'coll-title');
    ttl.append(tx('menu.collection', 'h2', 'ct-coll'), tx('garden.pick', 'h2', 'ct-pick'), this.count);
    head.append(ttl, close);
    const body = el('div', 'body');
    this.body = body;
    body.append(this.tabs, this.grid);
    let queued = false;
    body.addEventListener('scroll', () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; this.renderRange(); });
    }, { passive: true });
    addEventListener('resize', () => { if (this.isOpen) { this.range = [-1, -1]; this.renderRange(); } });
    sheet.append(head, body, this.detail);
    this.modal.appendChild(sheet);
    this.modal.addEventListener('pointerdown', e => { if (e.target === this.modal) this.close(); });
    parent.appendChild(this.modal);
    // portraits are rendered only when their card scrolls into view
    this.io = new IntersectionObserver(entries => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const cv = en.target as HTMLCanvasElement;
        this.io.unobserve(cv);
        // fine portrait: about two device pixels per art pixel, whatever the screen density
        const n = Math.max(48, Math.round((cv.clientWidth * (window.devicePixelRatio || 1)) / 2));
        cv.width = cv.height = n;
        stillPortrait(cv, genomeOf(speciesById(cv.dataset.id!)));
      }
    }, { root: body, rootMargin: '160px' });
    onLang(() => { if (this.chips.size) this.updateTabs(); if (this.isOpen) this.build(); });
  }

  get isOpen() { return this.modal.classList.contains('on'); }

  open() { this.picking = undefined; this.modal.classList.remove('picking'); this.body.scrollTop = 0; this.build(); this.modal.classList.add('on'); sound.menu(true); }

  /**
   * The collection opened above the garden to choose a resident: same tabs, cards and details,
   * without the koi already there; the detail's button adds the koi to the garden.
   */
  pick(exclude: string[], done: (uid: string) => void) {
    this.picking = { exclude, done };
    this.modal.parentElement?.appendChild(this.modal); // above the garden
    this.modal.classList.add('picking');
    this.detail.classList.remove('on');
    this.body.scrollTop = 0;
    this.build();
    void this.modal.offsetWidth; // the sheet slides in from its resting place
    this.modal.classList.add('on');
    sound.tap(2);
  }

  close() {
    if (!this.isOpen) return;
    this.modal.classList.remove('on'); this.detail.classList.remove('on');
    // once it has faded out, the cards go (and their portraits' memory with them)
    clearTimeout(this.releaseT);
    this.releaseT = window.setTimeout(() => { if (!this.isOpen) this.clearCards(); }, 400);
    if (this.picking) { this.picking = undefined; sound.tap(1); return; } // back to the garden, still open
    sound.menu(false); this.onClose?.();
  }

  private chips = new Map<string, HTMLButtonElement>();
  private sortBtn = el('button', 'pill sort');

  /** Tabs are built once and then only updated, so selection changes animate instead of snapping. */
  private buildTabs() {
    if (this.chips.size) return;
    const add = (key: string, label: string, cls: string, onClick: () => void) => {
      const b = cbtn('', 'sm ' + cls);
      // the selected colour lives on its own layer so it can fade in (gradients can't be transitioned)
      // dark label underneath, white copy riding on the colour layer: both move together, nothing snaps
      b.innerHTML = `<b class="lbl">${label}</b><i class="fill"><b class="lbl on">${label}</b></i>`;
      b.onclick = onClick;
      this.chips.set(key, b);
      this.tabs.appendChild(b);
      return b;
    };
    add('all', '<span>∞</span>', 'allchip', () => this.setFilter(-1, 1));
    add('fav', `${STAR}<span></span>`, 'favchip', () => this.setFilter('fav', 2));
    RARITIES.forEach((_, r) => {
      const b = add('r' + r, '<span></span>', 'chip', () => this.setFilter(r, r));
      setRarityVars(b, r);
      b.dataset.rarity = String(r);
      b.title = rarityName(r as Species['rarity']);
    });
    // sort pill: rotating arrows + a label window where labels roll up; its width is the widest label's,
    // so the pill never resizes and only transform/opacity animate
    this.sortBtn.innerHTML = '<svg viewBox="0 0 24 24" class="sort-ico"><path d="M8 4v16M8 4 4.5 7.5M8 4l3.5 3.5M16 20V4M16 20l-3.5-3.5M16 20l3.5-3.5"/></svg><span class="sort-win"><span class="sort-size"></span><span class="sort-lbl"></span></span>';
    this.sortBtn.onclick = () => {
      this.sort = SORTS[(SORTS.indexOf(this.sort) + 1) % SORTS.length];
      sound.tap(3);
      this.rollSort();
      // let the pill animation start on a clean frame before the grid reflows
      requestAnimationFrame(() => this.build(true));
    };
    this.tabs.appendChild(this.sortBtn);
  }

  private sortSpin = 0;
  private rollSort() {
    const win = this.sortBtn.querySelector('.sort-win')!;
    const old = win.querySelector<HTMLElement>('.sort-lbl:not(.out)');
    const lbl = el('span', 'sort-lbl', t(('coll.sort.' + this.sort) as Key));
    win.appendChild(lbl);
    const ease = 'cubic-bezier(.22,1,.36,1)';
    if (old) {
      old.classList.add('out');
      old.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-110%)', opacity: 0 }], { duration: 340, easing: ease, fill: 'forwards' }).onfinish = () => old.remove();
    }
    lbl.animate([{ transform: 'translateY(110%)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 380, easing: ease, fill: 'backwards' });
    const ico = this.sortBtn.querySelector<SVGElement>('.sort-ico')!;
    const from = this.sortSpin; this.sortSpin += 180;
    ico.animate([{ transform: `rotate(${from}deg)` }, { transform: `rotate(${this.sortSpin}deg)` }], { duration: 420, easing: 'cubic-bezier(.34,1.56,.64,1)', fill: 'forwards' });
  }

  private setFilter(f: number | 'fav', tap: number) {
    if (this.filter === f) return;
    this.filter = f;
    sound.tap(tap);
    this.build(true);
  }

  private updateTabs() {
    const all = this.game.save.koi;
    const sel = this.filter === -1 ? 'all' : this.filter === 'fav' ? 'fav' : 'r' + this.filter;
    for (const [k, b] of this.chips) b.classList.toggle('sel', k === sel);
    const favN = String(all.filter(k => k.fav).length);
    this.chips.get('fav')!.querySelectorAll('.lbl span').forEach(s => { s.textContent = favN; });
    RARITIES.forEach((_, r) => { const n = String(all.filter(k => speciesById(k.uid).rarity === r).length); this.chips.get('r' + r)!.querySelectorAll('.lbl span').forEach(s => { s.textContent = n; }); });
    const size = this.sortBtn.querySelector('.sort-size')!;
    size.innerHTML = SORTS.map(k => `<span>${t(('coll.sort.' + k) as Key)}</span>`).join('');
    const cur = this.sortBtn.querySelector('.sort-lbl:not(.out)');
    if (cur) cur.textContent = t(('coll.sort.' + this.sort) as Key);
  }

  /**
   * Rebuilds the grid. With `animate`, cards that stay glide to their new place (FLIP), leaving
   * cards shrink and fade out, and new cards pop in with a short stagger.
   */
  private build(animate = false) {
    const all = this.game.save.koi;
    this.count.textContent = `${all.length} koi`;
    this.buildTabs();
    this.updateTabs();

    let list = this.picking ? all.filter(k => !this.picking!.exclude.includes(k.uid)) : all.slice();
    if (this.filter === 'fav') list = list.filter(k => k.fav);
    else if (this.filter !== -1) list = list.filter(k => speciesById(k.uid).rarity === this.filter);
    const rar = (k: OwnedKoi) => speciesById(k.uid).rarity;
    if (this.sort === 'recent') list.sort((a, b) => b.caught - a.caught);
    if (this.sort === 'rarity') list.sort((a, b) => rar(b) - rar(a) || b.level - a.level);
    if (this.sort === 'level') list.sort((a, b) => b.level - a.level || rar(b) - rar(a));
    const ai = list.findIndex(k => k.uid === this.game.save.active);
    if (ai > 0) list.unshift(...list.splice(ai, 1));
    this.list = list;

    // FIRST: remember where every visible card was
    const before = new Map<string, DOMRect>();
    const leaving: HTMLElement[] = [];
    const keep = new Set(list.map(k => k.uid));
    if (animate) {
      for (const c of Array.from(this.grid.querySelectorAll<HTMLElement>('.kcard'))) {
        const r = c.getBoundingClientRect();
        before.set(c.dataset.uid!, r);
        if (!keep.has(c.dataset.uid!)) {
          // ghost of a leaving card, animated out above the grid
          const ghost = c.cloneNode(true) as HTMLElement;
          const host = this.modal.querySelector('.sheet')!.getBoundingClientRect();
          Object.assign(ghost.style, { position: 'absolute', left: r.left - host.left + 'px', top: r.top - host.top + 'px', width: r.width + 'px', height: r.height + 'px', margin: '0', zIndex: '3', pointerEvents: 'none' });
          const src = c.querySelector('canvas'), dst = ghost.querySelector('canvas');
          if (src && dst) dst.getContext('2d')!.drawImage(src, 0, 0);
          leaving.push(ghost);
        }
      }
    }

    this.clearCards();
    const sheet = this.modal.querySelector('.sheet')!;
    for (const gh of leaving) {
      sheet.appendChild(gh);
      gh.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.8)' }], { duration: 220, easing: 'ease-in', fill: 'forwards' }).onfinish = () => gh.remove();
    }
    if (!list.length) {
      this.grid.style.padding = '';
      const empty = el('div', 'coll-empty', t(this.filter === 'fav' ? 'coll.emptyFav' : 'coll.empty'));
      this.grid.appendChild(empty);
      if (animate) empty.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' });
      return;
    }
    this.renderRange();

    if (!animate) return;
    // LAST + INVERT + PLAY
    let entering = 0;
    for (const c of Array.from(this.grid.querySelectorAll<HTMLElement>('.kcard'))) {
      const old = before.get(c.dataset.uid!);
      const now = c.getBoundingClientRect();
      if (old) {
        const dx = old.left - now.left, dy = old.top - now.top;
        if (Math.abs(dx) + Math.abs(dy) > 0.5) c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' });
      } else if (now.top < innerHeight) {
        c.animate([{ opacity: 0, transform: 'scale(.82)' }, { opacity: 1, transform: 'scale(1)' }],
          { duration: 360, delay: Math.min(220, entering++ * 18), easing: 'cubic-bezier(.34,1.56,.64,1)', fill: 'backwards' });
      }
    }
  }

  /** the grid's columns and row height, read from its layout (cards are square) */
  private measure() {
    const cs = getComputedStyle(this.grid);
    const tracks = cs.gridTemplateColumns.split(' ').filter(s => s.endsWith('px'));
    this.cols = Math.max(1, tracks.length);
    const colW = parseFloat(tracks[0] ?? '100') || 100;
    this.rowH = colW + (parseFloat(cs.rowGap) || 0);
  }

  /** builds the cards of the rows in view (reusing those already there) and pads the rest */
  private renderRange() {
    const n = this.list.length;
    if (!n) return;
    this.measure();
    const rows = Math.ceil(n / this.cols);
    const gridTop = this.grid.getBoundingClientRect().top - this.body.getBoundingClientRect().top + this.body.scrollTop;
    const top = this.body.scrollTop - gridTop, view = this.body.clientHeight || innerHeight;
    const r0 = Math.max(0, Math.floor(top / this.rowH) - OVERSCAN);
    const r1 = Math.min(rows - 1, Math.ceil((top + view) / this.rowH) + OVERSCAN);
    if (r0 === this.range[0] && r1 === this.range[1] && this.cards.size) return;
    this.range = [r0, r1];
    this.grid.style.paddingTop = r0 * this.rowH + 'px';
    this.grid.style.paddingBottom = (rows - 1 - r1) * this.rowH + 'px';
    const next = new Map<string, HTMLElement>();
    const els: HTMLElement[] = [];
    for (let i = r0 * this.cols; i < Math.min(n, (r1 + 1) * this.cols); i++) {
      const o = this.list[i];
      const c = this.cards.get(o.uid) ?? this.card(o);
      next.set(o.uid, c);
      els.push(c);
    }
    for (const [uid, c] of this.cards) if (!next.has(uid)) this.dropCard(c);
    this.cards = next;
    this.grid.replaceChildren(...els);
  }

  /** a card leaves the grid: its portrait's memory is handed back at once */
  private dropCard(c: HTMLElement) {
    const cv = c.querySelector('canvas');
    if (cv) { this.io.unobserve(cv); cv.width = cv.height = 0; }
  }

  private clearCards() {
    for (const c of this.cards.values()) this.dropCard(c);
    this.cards.clear();
    this.range = [-1, -1];
    this.grid.replaceChildren();
    this.grid.style.padding = '';
  }

  /** Card = the koi itself: rarity bar on top, favourite star top-left, level badge top-right. */
  private card(o: OwnedKoi): HTMLElement {
    const s = speciesById(o.uid);
    const c = el('div', 'kcard' + (this.game.save.active === s.id ? ' active' : ''));
    setRarityVars(c, s.rarity);
    c.dataset.rarity = String(s.rarity);
    c.dataset.uid = s.id;
    c.title = rarityName(s.rarity);
    const cv = el('canvas');
    cv.width = cv.height = 40;
    cv.dataset.id = s.id;
    this.io.observe(cv);
    const fav = el('button', 'kfav' + (o.fav ? ' on' : ''), STAR);
    fav.setAttribute('aria-label', t(o.fav ? 'coll.unfav' : 'coll.fav'));
    fav.onclick = e => {
      e.stopPropagation();
      o.fav = !o.fav;
      fav.classList.toggle('on', !!o.fav);
      fav.classList.remove('pop'); void fav.offsetWidth; fav.classList.add('pop');
      sound.tap(o.fav ? 4 : 1);
      this.game.persist();
      if (this.filter === 'fav' && !o.fav) this.build(true); else this.updateTabs();
    };
    c.append(cv, fav, el('span', 'klvl', String(o.level)));
    if (this.game.save.active === s.id) c.append(el('span', 'kswim', `<i></i>${t('coll.now')}`));
    c.onclick = () => { sound.tap(2); this.showDetail(s); };
    return c;
  }

  private showDetail(s: Species) {
    const o = this.game.save.koi.find(k => k.uid === s.id)!;
    const d = this.detail;
    d.innerHTML = '';
    setRarityVars(d, s.rarity);
    d.dataset.rarity = String(s.rarity);
    const back = cbtn(ICONS.close, 'sm', 'back');
    back.classList.add('dclose');
    back.onclick = () => { d.classList.remove('on'); sound.tap(1); };
    const pic = el('div', 'dpic');
    const cv = el('canvas'); cv.width = cv.height = Math.max(64, Math.round((96 * (window.devicePixelRatio || 1)) / 2));
    pic.appendChild(cv);
    const g = genomeOf(s);
    const t0 = performance.now();
    let last = -1;
    const anim = () => {
      if (!d.classList.contains('on')) return;
      const now = performance.now();
      if (now - last > 80) { last = now; renderPortrait(cv, g, (now - t0) / 1000); }
      requestAnimationFrame(anim);
    };
    const info = el('div', 'dinfo');
    info.append(
      el('div', 'dname', rarityName(s.rarity)),
      el('div', 'dlvl', o.level >= 10 ? `${t('hud.level')} 10 · MAX` : `${t('hud.level')} ${o.level} · ${Math.round((o.exp / expToNext(o.level)) * 100)}% ${t('hud.exp')}`),
    );
    const fx = el('div', 'dfx');
    const bonus = o.bonus ? EFFECT_BY_ID.get(o.bonus) : undefined;
    const effects = bonus ? [...effectsOf(s), bonus] : effectsOf(s);
    if (!effects.length) fx.append(el('div', 'fx none', t('coll.noEffect')));
    for (const e of effects) {
      const row = el('div', 'fx' + (e === bonus ? ' bonus' : ''));
      // tags first (Lv.10 for the level-10 skill, then Active / Passive), then the skill name
      if (e === bonus) row.append(el('span', 'fx-kind b', t('coll.bonus')));
      row.append(el('span', 'fx-kind ' + (e.active ? 'a' : 'p'), e.active ? t('coll.active') : t('coll.passive')), el('b', '', effectName(e)), el('span', 'fx-desc', effectDesc(e) + (e.active ? ` (${e.active.cd}s)` : '')));
      fx.appendChild(row);
    }
    const isActive = this.game.save.active === s.id;
    // favourite: a plain star icon next to the close button (outline = no, filled = yes)
    const fav = el('button', 'dfavicon' + (o.fav ? ' on' : ''), STAR);
    fav.setAttribute('aria-label', t(o.fav ? 'coll.unfav' : 'coll.fav'));
    fav.onclick = () => {
      o.fav = !o.fav;
      fav.classList.toggle('on', !!o.fav);
      fav.setAttribute('aria-label', t(o.fav ? 'coll.unfav' : 'coll.fav'));
      fav.classList.remove('pop'); void fav.offsetWidth; fav.classList.add('pop');
      sound.tap(o.fav ? 4 : 1);
      this.game.persist();
      this.build();
    };
    const swim = el('button', 'pill go');
    const picking = this.picking;
    if (picking) {
      swim.textContent = t('garden.add');
      swim.onclick = () => { this.close(); picking.done(s.id); };
    } else {
      swim.textContent = isActive ? t('coll.swimming') : t('coll.swim');
      swim.disabled = isActive;
      swim.onclick = () => { this.game.setActive(s.id); this.game.persist(); sound.chime(true); this.close(); };
    }
    d.append(back, fav, pic, info, fx, swim);
    d.classList.add('on');
    anim();
  }
}
