import { sound } from '../audio/sound';
import { stillPortrait, type Game } from '../game/game';
import { genomeOf, RARITIES, rarityOf, setRarityVars, rarityName, speciesById, type Species } from '../game/koi/catalog';
import { findKoi, type OwnedKoi } from '../save/save';
import { MAX_LEVEL } from '../game/progression';
import { EFFECTS, effectName, effectsOf } from '../game/effects';
import { getLang, onLang, t, tf, type Key } from '../i18n';
import { cbtn, el, ICONS, tx } from './dom';
import { KoiDetail, koiCard, STAR, swimAction } from './koicard';

type Sort = 'recent' | 'rarity' | 'level';
const SORTS: Sort[] = ['recent', 'rarity', 'level'];
/** a koi holds at most four skills (three for a mythic, plus its level-10 bonus): as many to filter on */
const MAX_SKILLS = 4;
const SKILL_ICON = '<svg viewBox="0 0 24 24" class="skl-ico"><path d="M10 3.5l1.7 4.8 4.8 1.7-4.8 1.7L10 16.5l-1.7-4.8L3.5 10l4.8-1.7zM18 14l.9 2.1 2.1.9-2.1.9L18 20l-.9-2.1-2.1-.9 2.1-.9z"/></svg>';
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
  /** skills every koi shown must have (up to four, in the order they were picked) */
  private skills: string[] = [];
  private skillBtn = el('button', 'pill skl');
  private skillRow = el('div', 'coll-skl');
  private skillMenu = el('div', 'skl-menu');
  /** the menu's options, built once (and again for a new language), then only updated */
  private skillOpts = new Map<string, { b: HTMLButtonElement; n: HTMLElement }>();
  /** each koi's own skills, by id (a species' skills never change; its level-10 bonus is read apart) */
  private skillIds = new Map<string, string[]>();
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
    body.append(this.tabs, this.skillRow, this.grid);
    let queued = false;
    body.addEventListener('scroll', () => {
      this.toggleSkills(false);
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; this.renderRange(); });
    }, { passive: true });
    addEventListener('resize', () => { if (this.isOpen) this.renderRange(true); });
    sheet.append(head, body, this.skillMenu, this.detail.el);
    this.modal.appendChild(sheet);
    this.modal.addEventListener('pointerdown', e => { if (e.target === this.modal) this.close(); });
    // a tap anywhere else closes the skills menu
    this.modal.addEventListener('pointerdown', e => { const n = e.target as Node; if (!this.skillMenu.contains(n) && !this.skillBtn.contains(n)) this.toggleSkills(false); });
    parent.appendChild(this.modal);
    onLang(() => { this.skillOpts.clear(); this.skillMenu.replaceChildren(); if (this.chips.size) this.updateTabs(); if (this.isOpen) this.build(); });
  }

  get isOpen() { return this.modal.classList.contains('on'); }

  open() { this.picking = undefined; this.modal.classList.remove('picking'); this.body.scrollTop = 0; this.counts.n = -1; this.build(); this.modal.classList.add('on'); sound.menu(true); }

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
    this.counts.n = -1;
    this.build();
    void this.modal.offsetWidth; // the sheet slides in from its resting place
    this.modal.classList.add('on');
    sound.tap(2);
  }

  close() {
    if (!this.isOpen) return;
    this.modal.classList.remove('on'); this.detail.close(); this.toggleSkills(false);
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
    // skills pill: opens the menu of skills to filter on; a badge says how many are chosen
    this.skillBtn.innerHTML = `${SKILL_ICON}<span class="skl-txt"></span><b class="skl-n"></b>`;
    this.skillBtn.onclick = e => { e.stopPropagation(); this.toggleSkills(); };
    // the two pills stay side by side, on the right (on a narrow screen, together on the next line)
    const tools = el('div', 'coll-tools');
    tools.appendChild(this.skillBtn);
    this.tabs.appendChild(tools);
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
    tools.appendChild(this.sortBtn);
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
    this.refreshSkillMenu();
  }

  /**
   * How many koi of each rarity, and favourites, among those with the chosen skills (one pass, kept
   * until the collection, the favourites or the skills change; redone at every opening)
   */
  private counts = { n: -1, ver: -1, adult: false, skills: '', r: [0, 0, 0, 0, 0, 0, 0], fav: 0, all: 0 };
  private favVer = 0;
  /** choosing a garden resident: only level-10 koi can breed, so only they are offered */
  private get adultsOnly() { return !!this.picking; }
  private tally() {
    const all = this.game.save.koi, c = this.counts, adult = this.adultsOnly, sk = this.skills.join();
    if (c.n === all.length && c.ver === this.favVer && c.adult === adult && c.skills === sk) return c;
    c.r = [0, 0, 0, 0, 0, 0, 0]; c.fav = 0; c.all = 0;
    for (let i = 0; i < all.length; i++) {
      const k = all[i];
      if (adult && k.level < MAX_LEVEL) continue;
      if (!this.hasSkills(k)) continue;
      c.r[rarityOf(k.uid)]++; c.all++;
      if (k.fav) c.fav++;
    }
    c.n = all.length; c.ver = this.favVer; c.adult = adult; c.skills = sk;
    return c;
  }

  /** a koi's own skills (commons have none: only a level-10 bonus, read apart) */
  private ownSkills(uid: string): string[] {
    if (rarityOf(uid) === 0) return [];
    let ids = this.skillIds.get(uid);
    if (!ids) {
      if (this.skillIds.size > 500_000) this.skillIds.clear();
      ids = effectsOf(speciesById(uid)).map(e => e.id);
      this.skillIds.set(uid, ids);
    }
    return ids;
  }
  /** the koi has every chosen skill (its own or its level-10 bonus) */
  private hasSkills(k: OwnedKoi): boolean {
    const want = this.skills;
    if (!want.length) return true;
    const own = this.ownSkills(k.uid);
    for (const id of want) if (id !== k.bonus && !own.includes(id)) return false;
    return true;
  }

  /**
   * For every skill, how many koi would still be shown with it added to the chosen ones (the tab and
   * the garden's rules applying): one pass over the koi shown now
   */
  private skillCounts(): Map<string, number> {
    const out = new Map<string, number>();
    const f = this.filter, adult = this.adultsOnly, ex = this.picking ? new Set(this.picking.exclude) : null;
    for (const k of this.game.save.koi) {
      if ((adult && k.level < MAX_LEVEL) || (ex && ex.has(k.uid))) continue;
      if (f !== -1 && (f === 'fav' ? !k.fav : rarityOf(k.uid) !== f)) continue;
      if (!this.hasSkills(k)) continue;
      for (const id of this.ownSkills(k.uid)) out.set(id, (out.get(id) ?? 0) + 1);
      if (k.bonus) out.set(k.bonus, (out.get(k.bonus) ?? 0) + 1);
    }
    return out;
  }

  /** opens or closes the skills menu, under its pill */
  private toggleSkills(on = !this.skillMenu.classList.contains('on')) {
    if (on === this.skillMenu.classList.contains('on')) return;
    if (on) {
      this.buildSkillMenu();
      this.refreshSkillMenu();
      const sheet = this.modal.querySelector('.sheet')!;
      const hs = sheet.getBoundingClientRect(), hb = this.skillBtn.getBoundingClientRect();
      const w = Math.min(440, hs.width - 24);
      const left = Math.max(12, Math.min(hb.right - hs.left - w, hs.width - w - 12));
      const top = hb.bottom - hs.top + sheet.scrollTop + 8;
      Object.assign(this.skillMenu.style, { width: w + 'px', left: left + 'px', top: top + 'px', maxHeight: Math.max(220, hs.bottom - hb.bottom - 20) + 'px' });
      this.skillMenu.scrollTop = 0;
      sound.tap(2);
    }
    this.skillMenu.classList.toggle('on', on);
    this.skillBtn.classList.toggle('open', on);
  }

  /** the menu: a header (how many may be chosen, clear), then every skill grouped by its rarity */
  private buildSkillMenu() {
    if (this.skillOpts.size) return;
    const head = el('div', 'skl-head');
    const clear = el('button', 'skl-clear', t('coll.skillsClear')) as HTMLButtonElement;
    clear.onclick = () => { if (!this.skills.length) return; this.skills = []; sound.tap(1); this.skillsChanged(); };
    head.append(el('b', '', t('coll.skills')), el('span', 'skl-max', tf('coll.skillsMax', { n: MAX_SKILLS })), clear);
    this.skillMenu.replaceChildren(head);
    for (let tier = 1; tier <= 6; tier++) {
      const group = el('div', 'skl-tier');
      setRarityVars(group, tier);
      const opts = el('div', 'skl-opts');
      for (const e of EFFECTS) {
        if (e.tier !== tier) continue;
        const b = el('button', 'skl-opt') as HTMLButtonElement;
        const n = el('small');
        b.append(el('span', '', effectName(e)), n);
        b.onclick = () => this.toggleSkill(e.id);
        opts.appendChild(b);
        this.skillOpts.set(e.id, { b, n });
      }
      group.append(el('span', 'skl-rar', rarityName(tier as Species['rarity'])), opts);
      this.skillMenu.appendChild(group);
    }
  }

  /** the options' state: chosen, how many koi each would leave, out of reach (none, or four chosen) */
  private refreshSkillMenu() {
    if (!this.skillOpts.size) return;
    const counts = this.skillCounts(), full = this.skills.length >= MAX_SKILLS;
    for (const [id, { b, n }] of this.skillOpts) {
      const sel = this.skills.includes(id), c = counts.get(id) ?? 0;
      b.classList.toggle('sel', sel);
      b.disabled = !sel && (full || !c);
      n.textContent = String(c);
    }
    (this.skillMenu.querySelector('.skl-clear') as HTMLButtonElement).disabled = !this.skills.length;
  }

  private toggleSkill(id: string) {
    const i = this.skills.indexOf(id);
    if (i >= 0) this.skills.splice(i, 1);
    else if (this.skills.length < MAX_SKILLS) this.skills.push(id);
    else return;
    sound.tap(i >= 0 ? 1 : 3);
    this.skillsChanged();
  }

  /** the chosen skills changed: the menu at once, then the grid on a clean frame (cards glide) */
  private skillsChanged() {
    this.refreshSkillMenu();
    requestAnimationFrame(() => this.build(true));
  }

  /** the pill's badge and the row of chosen skills under the tabs (a tap on one takes it off) */
  private updateSkills() {
    this.skillBtn.querySelector('.skl-txt')!.textContent = t('coll.skills');
    const badge = this.skillBtn.querySelector<HTMLElement>('.skl-n')!;
    const n = this.skills.length ? String(this.skills.length) : '';
    if (badge.textContent !== n) {
      badge.textContent = n;
      if (n) badge.animate([{ transform: 'scale(.3)' }, { transform: 'scale(1.25)', offset: 0.6 }, { transform: 'scale(1)' }], { duration: 380, easing: 'cubic-bezier(.34,1.56,.64,1)' });
    }
    this.skillBtn.classList.toggle('has', !!n);
    const shown = new Set(Array.from(this.skillRow.children, c => (c as HTMLElement).dataset.id));
    this.skillRow.replaceChildren(...this.skills.map(id => {
      const e = EFFECTS.find(x => x.id === id)!;
      const c = el('button', 'skl-chip', `<span></span><i>×</i>`);
      c.dataset.id = id;
      c.querySelector('span')!.textContent = effectName(e);
      setRarityVars(c, e.tier);
      c.setAttribute('aria-label', `${effectName(e)} ×`);
      c.onclick = () => this.toggleSkill(id);
      if (!shown.has(id)) c.animate([{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'scale(1.08)', offset: 0.6 }, { opacity: 1, transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.34,1.56,.64,1)' });
      return c;
    }));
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
    this.updateSkills();
  }

  private updateCount() { this.count.textContent = tf('coll.count', { n: this.tally().all.toLocaleString(getLang()) }); }

  /**
   * A koi joined while the collection is open (auto play goes on behind it): the counts follow at once
   * and its card glides in, unless the list is scrolled or a koi is being looked at (nothing moves then).
   */
  added() {
    if (!this.isOpen || this.picking) return;
    if (!this.detail.isOpen && this.body.scrollTop < 4) { this.build(true); return; }
    this.updateTabs();
    this.updateCount();
  }

  /**
   * Rebuilds the grid. With `animate`, cards that stay glide to their new place (FLIP), leaving
   * cards shrink and fade out, and new cards pop in with a short stagger.
   */
  private build(animate = false) {
    const all = this.game.save.koi;
    this.buildTabs();
    this.updateTabs();
    this.updateCount();

    this.list = this.order(all);

    // FIRST: remember where every visible card was
    const before = new Map<string, DOMRect>();
    const leaving: HTMLElement[] = [];
    // a card shown now leaves if its koi no longer passes the filter (checked for those cards only)
    const f = this.filter;
    const adult = this.adultsOnly;
    const stays = (uid: string) => { const k = findKoi(this.game.save, uid); return !!k && (!adult || k.level >= MAX_LEVEL) && (f === -1 || (f === 'fav' ? !!k.fav : rarityOf(uid) === f)) && this.hasSkills(k); };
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
      const empty = el('div', 'coll-empty', t(this.skills.length ? 'coll.emptySkills' : this.adultsOnly && !this.tally().all ? 'garden.noAdult' : this.filter === 'fav' ? 'coll.emptyFav' : 'coll.empty'));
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
    const keep = (k: OwnedKoi) => (!adult || k.level >= MAX_LEVEL) && (f === -1 || (f === 'fav' ? !!k.fav : rarityOf(k.uid) === f)) && !(ex && ex.has(k.uid)) && this.hasSkills(k);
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
