import { sound } from '../audio/sound';
import { stillPortrait, type Game } from '../game/game';
import { genomeOf, RARITIES, rarityOf, setRarityVars, rarityName, speciesById, type Species } from '../game/koi/catalog';
import { findKoi, type OwnedKoi } from '../save/save';
import { MAX_LEVEL } from '../game/progression';
import { getLang, onLang, t, tf, type Key } from '../i18n';
import { cbtn, el, ICONS, tx } from './dom';
import { KoiDetail, koiCard, STAR, swimAction } from './koicard';

type Sort = 'recent' | 'rarity' | 'level';
const SORTS: Sort[] = ['recent', 'rarity', 'level'];
/** rows built beyond each edge of the visible part of the grid */
const OVERSCAN = 2;

/** Collection of befriended koi (unlimited): favourites, rarity filters, sorting, detail sheet. */
export class Collection {
  modal = el('div', 'modal coll');
  private grid = el('div', 'coll-grid');
  private tabs = el('div', 'coll-tabs');
  private detail: KoiDetail;
  private count = el('div', 'coll-count');
  private filter: number | 'fav' | -1 = -1;
  private sort: Sort = 'recent';
  private list: OwnedKoi[] = [];
  /**
   * A virtual list, made to hold a million koi: only the cards in view (and a couple of rows
   * around) exist, absolutely placed in a grid as tall as the whole list (so the scrollbar is right
   * from the start); past a few million pixels the list is scaled into the scroll range. Portraits
   * are drawn a few per frame (within a time budget) and the latest few hundred are kept, so
   * scrolling back is instant. Sorting and filtering go through the list in one pass (no sort).
   */
  private body!: HTMLElement;
  private cards = new Map<string, HTMLElement>();
  private geo = { cols: 1, cell: 100, gap: 10, rowH: 110, H: 0, ratio: 1 };
  private releaseT = 0;
  private portraits = new Map<string, HTMLCanvasElement>();
  private queue = new Set<HTMLElement>();
  private drawing = false;
  /** when choosing a koi for the garden: who is left out, and what to do with the one chosen */
  private picking?: { exclude: string[]; done: (uid: string) => void };
  onClose?: () => void;

  constructor(parent: HTMLElement, private game: Game) {
    this.detail = new KoiDetail(game);
    // a star toggled in the detail: the card behind follows
    this.detail.onFav = () => { const o = this.detailOf; if (!o) return; this.favChanged(o); this.cards.get(o.uid)?.querySelector('.kfav')?.classList.toggle('on', !!o.fav); };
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
    addEventListener('resize', () => { if (this.isOpen) this.renderRange(true); });
    sheet.append(head, body, this.detail.el);
    this.modal.appendChild(sheet);
    this.modal.addEventListener('pointerdown', e => { if (e.target === this.modal) this.close(); });
    parent.appendChild(this.modal);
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
    this.detail.close();
    this.body.scrollTop = 0;
    this.build();
    void this.modal.offsetWidth; // the sheet slides in from its resting place
    this.modal.classList.add('on');
    sound.tap(2);
  }

  close() {
    if (!this.isOpen) return;
    this.modal.classList.remove('on'); this.detail.close();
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

  /** how many koi of each rarity, and favourites (one pass, kept until the collection changes) */
  private counts = { n: -1, ver: -1, adult: false, r: [0, 0, 0, 0, 0, 0, 0], fav: 0, all: 0 };
  private favVer = 0;
  /** choosing a garden resident: only level-10 koi can breed, so only they are offered */
  private get adultsOnly() { return !!this.picking; }
  private tally() {
    const all = this.game.save.koi, c = this.counts, adult = this.adultsOnly;
    if (c.n === all.length && c.ver === this.favVer && c.adult === adult) return c;
    c.r = [0, 0, 0, 0, 0, 0, 0]; c.fav = 0; c.all = 0;
    for (let i = 0; i < all.length; i++) {
      const k = all[i];
      if (adult && k.level < MAX_LEVEL) continue;
      c.r[rarityOf(k.uid)]++; c.all++;
      if (k.fav) c.fav++;
    }
    c.n = all.length; c.ver = this.favVer; c.adult = adult;
    return c;
  }

  private updateTabs() {
    const c = this.tally();
    const sel = this.filter === -1 ? 'all' : this.filter === 'fav' ? 'fav' : 'r' + this.filter;
    for (const [k, b] of this.chips) b.classList.toggle('sel', k === sel);
    const favN = String(c.fav);
    this.chips.get('fav')!.querySelectorAll('.lbl span').forEach(s => { s.textContent = favN; });
    RARITIES.forEach((_, r) => { const n = String(c.r[r]); this.chips.get('r' + r)!.querySelectorAll('.lbl span').forEach(s => { s.textContent = n; }); });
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
    this.buildTabs();
    this.updateTabs();
    this.count.textContent = tf('coll.count', { n: this.tally().all.toLocaleString(getLang()) });

    this.list = this.order(all);

    // FIRST: remember where every visible card was
    const before = new Map<string, DOMRect>();
    const leaving: HTMLElement[] = [];
    // a card shown now leaves if its koi no longer passes the filter (checked for those cards only)
    const f = this.filter;
    const adult = this.adultsOnly;
    const stays = (uid: string) => { const k = findKoi(this.game.save, uid); return !!k && (!adult || k.level >= MAX_LEVEL) && (f === -1 || (f === 'fav' ? !!k.fav : rarityOf(uid) === f)); };
    if (animate) {
      for (const c of Array.from(this.grid.querySelectorAll<HTMLElement>('.kcard'))) {
        const r = c.getBoundingClientRect();
        before.set(c.dataset.uid!, r);
        if (!stays(c.dataset.uid!)) {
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

    this.clearCards(true);
    const sheet = this.modal.querySelector('.sheet')!;
    for (const gh of leaving) {
      sheet.appendChild(gh);
      gh.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.8)' }], { duration: 220, easing: 'ease-in', fill: 'forwards' }).onfinish = () => gh.remove();
    }
    const list = this.list;
    if (!list.length) {
      this.grid.style.height = '';
      const empty = el('div', 'coll-empty', t(this.adultsOnly && !this.tally().all ? 'garden.noAdult' : this.filter === 'fav' ? 'coll.emptyFav' : 'coll.empty'));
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

  /**
   * The list in display order, in one pass: newest first ('recent': the collection is kept in the
   * order koi were befriended), or bucketed by rarity then level ('rarity'), level then rarity
   * ('level'); the koi swimming now first. Never a comparison sort: a million koi take a blink.
   */
  private order(all: OwnedKoi[]): OwnedKoi[] {
    const f = this.filter, ex = this.picking ? new Set(this.picking.exclude) : null, active = this.game.save.active;
    const adult = this.adultsOnly;
    const keep = (k: OwnedKoi) => (!adult || k.level >= MAX_LEVEL) && (f === -1 || (f === 'fav' ? !!k.fav : rarityOf(k.uid) === f)) && !(ex && ex.has(k.uid));
    let lead: OwnedKoi | undefined;
    const out: OwnedKoi[] = [];
    if (this.sort === 'recent') {
      for (let i = all.length - 1; i >= 0; i--) { const k = all[i]; if (!keep(k)) continue; if (k.uid === active) lead = k; else out.push(k); }
    } else {
      // buckets[a][b]: a = first key (descending), b = second key (descending); newest first inside
      const byRar = this.sort === 'rarity';
      const buckets: OwnedKoi[][][] = Array.from({ length: byRar ? 7 : 11 }, () => Array.from({ length: byRar ? 11 : 7 }, () => []));
      for (let i = all.length - 1; i >= 0; i--) {
        const k = all[i];
        if (!keep(k)) continue;
        if (k.uid === active) { lead = k; continue; }
        const r = rarityOf(k.uid), l = Math.max(0, Math.min(10, k.level | 0));
        (byRar ? buckets[r][l] : buckets[l][r]).push(k);
      }
      for (let a = buckets.length - 1; a >= 0; a--) for (let b = buckets[a].length - 1; b >= 0; b--) for (const k of buckets[a][b]) out.push(k);
    }
    if (lead) out.unshift(lead);
    return out;
  }

  /** columns, card size and the grid's height (the same sizes the stylesheet used to give) */
  private layout() {
    const W = this.grid.clientWidth || this.body.clientWidth || 600;
    const vmin = Math.min(innerWidth, innerHeight) / 100;
    const narrow = innerWidth <= 520;
    const min = narrow ? 84 : Math.max(96, Math.min(160, 9.5 * vmin));
    const gap = narrow ? 8 : Math.max(10, Math.min(16, vmin));
    const cols = Math.max(1, Math.floor((W + gap) / (min + gap)));
    const cell = (W - gap * (cols - 1)) / cols, rowH = cell + gap;
    const total = Math.max(0, Math.ceil(this.list.length / cols) * rowH - gap);
    // browsers cap an element's height: past that, the list is scaled into the scroll range
    const view = this.body.clientHeight || innerHeight;
    const H = Math.min(total, 6_000_000);
    const ratio = total > H ? (total - view) / Math.max(1, H - view) : 1;
    this.geo = { cols, cell, gap, rowH, H, ratio };
    this.grid.style.height = H + 'px';
  }

  /** places the cards of the rows in view (reusing those already there); `relayout` after a resize */
  private renderRange(relayout = false) {
    const n = this.list.length;
    if (!n || !this.modal.isConnected) return;
    if (relayout || !this.geo.H) this.layout();
    const g = this.geo;
    const gridTop = this.grid.offsetTop;
    const view = this.body.clientHeight || innerHeight;
    const s = Math.max(0, Math.min(g.H, this.body.scrollTop - gridTop));
    const vs = s * g.ratio; // where the view is in the whole (unscaled) list
    const rows = Math.ceil(n / g.cols);
    const r0 = Math.max(0, Math.floor(vs / g.rowH) - OVERSCAN);
    const r1 = Math.min(rows - 1, Math.ceil((vs + view) / g.rowH) + OVERSCAN);
    const next = new Map<string, HTMLElement>();
    const fresh: HTMLElement[] = [];
    for (let i = r0 * g.cols; i < Math.min(n, (r1 + 1) * g.cols); i++) {
      const o = this.list[i];
      let c = this.cards.get(o.uid);
      if (!c) { c = this.card(o); fresh.push(c); }
      next.set(o.uid, c);
      const row = Math.floor(i / g.cols), col = i - row * g.cols;
      const x = col * (g.cell + g.gap), y = row * g.rowH - vs + s;
      const st = c.style;
      st.left = x + 'px'; st.top = y + 'px';
      if (st.width !== g.cell + 'px') { st.width = st.height = g.cell + 'px'; }
    }
    for (const [uid, c] of this.cards) if (!next.has(uid)) this.dropCard(c);
    this.cards = next;
    if (fresh.length) this.grid.append(...fresh);
    this.pump();
  }

  /** draws waiting portraits a few at a time, within a few milliseconds per frame */
  private pump() {
    if (this.drawing || !this.queue.size) return;
    this.drawing = true;
    requestAnimationFrame(() => {
      this.drawing = false;
      const t0 = performance.now();
      for (const c of this.queue) {
        this.queue.delete(c);
        if (c.isConnected) this.paint(c);
        if (performance.now() - t0 > 5) break;
      }
      this.pump();
    });
  }

  /** a card's portrait: from the kept ones, or drawn now (then kept) */
  private paint(c: HTMLElement) {
    const uid = c.dataset.uid!;
    const n = Math.max(48, Math.round((this.geo.cell * (window.devicePixelRatio || 1)) / 2));
    const key = uid + '|' + n;
    let cv = this.portraits.get(key);
    if (cv) this.portraits.delete(key);
    else {
      cv = el('canvas');
      cv.width = cv.height = n;
      stillPortrait(cv, genomeOf(speciesById(uid)));
    }
    this.portraits.set(key, cv); // most recent last
    while (this.portraits.size > 600) {
      const [k, old] = this.portraits.entries().next().value!;
      this.portraits.delete(k);
      if (!old.isConnected) old.width = old.height = 0;
    }
    const was = c.querySelector('canvas');
    if (was !== cv) { cv.classList.remove('in'); if (was) was.replaceWith(cv); else c.prepend(cv); }
    if (!cv.classList.contains('in')) requestAnimationFrame(() => cv!.classList.add('in'));
  }

  /** a card leaves the grid (its portrait stays among the kept ones) */
  private dropCard(c: HTMLElement) {
    this.queue.delete(c);
    c.remove();
  }

  /** `keep`: the portraits are kept (a filter changed); otherwise they go too (closed) */
  private clearCards(keep = false) {
    for (const c of this.cards.values()) this.dropCard(c);
    this.cards.clear();
    this.queue.clear();
    this.grid.replaceChildren();
    this.grid.style.height = '';
    this.geo.H = 0;
    if (!keep) { for (const cv of this.portraits.values()) cv.width = cv.height = 0; this.portraits.clear(); }
  }

  /** Card = the koi itself (see koiCard); its portrait at once if kept, otherwise within the next frames */
  private card(o: OwnedKoi): HTMLElement {
    const c = koiCard(this.game, o, () => this.showDetail(o), () => this.favChanged(o));
    const n = Math.max(48, Math.round((this.geo.cell * (window.devicePixelRatio || 1)) / 2));
    if (this.portraits.has(o.uid + '|' + n)) this.paint(c); else this.queue.add(c);
    return c;
  }

  private favChanged(o: OwnedKoi) {
    this.favVer++;
    if (this.filter === 'fav' && !o.fav) this.build(true); else this.updateTabs();
  }

  private showDetail(o: OwnedKoi) {
    const picking = this.picking;
    this.detailOf = o;
    this.detail.show(o, picking
      ? { label: t('garden.add'), run: () => { this.close(); picking.done(o.uid); } }
      : swimAction(this.game, o, () => this.close()));
  }
  private detailOf?: OwnedKoi;

}
