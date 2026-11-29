import { sound } from '../audio/sound';
import { EFFECT_BY_ID, effectDesc, effectName, effectsOf } from '../game/effects';
import { renderPortrait, type Game } from '../game/game';
import { genomeOf, RARITIES, RARITY_COLOR, rarityName, speciesById, speciesName, type Species } from '../game/koi/catalog';
import { expToNext } from '../game/progression';
import type { OwnedKoi } from '../save/save';
import { onLang, t, type Key } from '../i18n';
import { cbtn, el, ICONS, snack, tx } from './dom';

type Sort = 'recent' | 'rarity' | 'level' | 'name';
const SORTS: Sort[] = ['recent', 'rarity', 'level', 'name'];
const BATCH = 48;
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
  private shown = 0;
  private io: IntersectionObserver;
  private more: IntersectionObserver;
  private sentinel = el('div', 'coll-sentinel');
  onClose?: () => void;

  constructor(parent: HTMLElement, private game: Game) {
    const sheet = el('div', 'sheet wide');
    const head = el('header');
    const close = cbtn(ICONS.close, 'sm', 'close');
    close.onclick = () => this.close();
    const ttl = el('div', 'coll-title');
    ttl.append(tx('menu.collection', 'h2'), this.count);
    head.append(ttl, close);
    const body = el('div', 'body');
    body.append(this.tabs, this.grid);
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
        renderPortrait(cv, genomeOf(speciesById(cv.dataset.id!)));
      }
    }, { root: body, rootMargin: '160px' });
    // cards are appended in batches as you scroll (the collection has no size limit)
    this.more = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) this.appendBatch(); }, { root: body, rootMargin: '300px' });
    onLang(() => { if (this.isOpen) this.build(); });
  }

  get isOpen() { return this.modal.classList.contains('on'); }

  open() { this.build(); this.modal.classList.add('on'); sound.menu(true); }
  close() {
    if (!this.isOpen) return;
    this.modal.classList.remove('on'); this.detail.classList.remove('on'); sound.menu(false); this.onClose?.();
  }

  private chip(label: string, sel: boolean, onClick: () => void, cls = '') {
    const b = cbtn('', 'sm ' + cls + (sel ? ' sel' : ''));
    b.innerHTML = label;
    b.onclick = onClick;
    return b;
  }

  private build() {
    const all = this.game.save.koi;
    this.count.textContent = `${all.length} koi`;
    this.tabs.innerHTML = '';
    this.tabs.append(
      this.chip('∞', this.filter === -1, () => { this.filter = -1; sound.tap(1); this.build(); }),
      this.chip(`${STAR}<span>${all.filter(k => k.fav).length}</span>`, this.filter === 'fav', () => { this.filter = 'fav'; sound.tap(2); this.build(); }, 'favchip'),
    );
    RARITIES.forEach((_, r) => {
      const n = all.filter(k => speciesById(k.uid).rarity === r).length;
      const b = this.chip(`<span>${n}</span>`, this.filter === r, () => { this.filter = r; sound.tap(r); this.build(); }, 'chip');
      b.style.setProperty('--rc', RARITY_COLOR[r]);
      b.dataset.rarity = String(r);
      b.title = rarityName(r as Species['rarity']);
      this.tabs.appendChild(b);
    });
    const sortBtn = el('button', 'pill sort');
    sortBtn.textContent = t(('coll.sort.' + this.sort) as Key);
    sortBtn.onclick = () => { this.sort = SORTS[(SORTS.indexOf(this.sort) + 1) % SORTS.length]; sound.tap(3); this.build(); };
    this.tabs.appendChild(sortBtn);

    // filter + sort
    let list = all.slice();
    if (this.filter === 'fav') list = list.filter(k => k.fav);
    else if (this.filter !== -1) list = list.filter(k => speciesById(k.uid).rarity === this.filter);
    const rar = (k: OwnedKoi) => speciesById(k.uid).rarity;
    if (this.sort === 'recent') list.sort((a, b) => b.caught - a.caught);
    if (this.sort === 'rarity') list.sort((a, b) => rar(b) - rar(a) || b.level - a.level);
    if (this.sort === 'level') list.sort((a, b) => b.level - a.level || rar(b) - rar(a));
    if (this.sort === 'name') list.sort((a, b) => speciesName(speciesById(a.uid)).localeCompare(speciesName(speciesById(b.uid))));
    // the koi you swim with always comes first
    const ai = list.findIndex(k => k.uid === this.game.save.active);
    if (ai > 0) list.unshift(...list.splice(ai, 1));
    this.list = list;

    this.grid.innerHTML = '';
    this.more.disconnect();
    this.shown = 0;
    if (!list.length) {
      this.grid.appendChild(el('div', 'coll-empty', t(this.filter === 'fav' ? 'coll.emptyFav' : 'coll.empty')));
      return;
    }
    this.appendBatch();
  }

  private appendBatch() {
    const end = Math.min(this.list.length, this.shown + BATCH);
    this.sentinel.remove();
    for (let i = this.shown; i < end; i++) this.grid.appendChild(this.card(this.list[i]));
    this.shown = end;
    if (this.shown < this.list.length) { this.grid.appendChild(this.sentinel); this.more.observe(this.sentinel); }
  }

  private card(o: OwnedKoi): HTMLElement {
    const s = speciesById(o.uid);
    const c = el('div', 'kcard' + (this.game.save.active === s.id ? ' active' : ''));
    c.style.setProperty('--rc', RARITY_COLOR[s.rarity]);
    c.dataset.rarity = String(s.rarity);
    const cv = el('canvas');
    cv.width = cv.height = 48;
    cv.dataset.id = s.id;
    this.io.observe(cv);
    const pic = el('div', 'kpic'); pic.appendChild(cv);
    const fav = el('button', 'kfav' + (o.fav ? ' on' : ''), STAR);
    fav.setAttribute('aria-label', t(o.fav ? 'coll.unfav' : 'coll.fav'));
    fav.onclick = e => {
      e.stopPropagation();
      o.fav = !o.fav;
      fav.classList.toggle('on', !!o.fav);
      fav.classList.remove('pop'); void fav.offsetWidth; fav.classList.add('pop');
      sound.tap(o.fav ? 4 : 1);
      this.game.persist();
      if (this.filter === 'fav' && !o.fav) c.remove();
      const favCount = this.tabs.querySelector('.favchip span');
      if (favCount) favCount.textContent = String(this.game.save.koi.filter(k => k.fav).length);
    };
    c.append(fav, pic, el('div', 'kname', speciesName(s)), el('div', 'kmeta', `${rarityName(s.rarity)} · ${t('hud.level')} ${o.level}`));
    c.onclick = () => { sound.tap(2); this.showDetail(s); };
    return c;
  }

  private showDetail(s: Species) {
    const o = this.game.save.koi.find(k => k.uid === s.id)!;
    const d = this.detail;
    d.innerHTML = '';
    d.style.setProperty('--rc', RARITY_COLOR[s.rarity]);
    d.dataset.rarity = String(s.rarity);
    const back = cbtn(ICONS.close, 'sm', 'back');
    back.classList.add('dclose');
    back.onclick = () => { d.classList.remove('on'); sound.tap(1); };
    const pic = el('div', 'dpic');
    const cv = el('canvas'); cv.width = cv.height = 72;
    pic.appendChild(cv);
    const g = genomeOf(s);
    const t0 = performance.now();
    const anim = () => { if (!d.classList.contains('on')) return; renderPortrait(cv, g, (performance.now() - t0) / 1000); requestAnimationFrame(anim); };
    const info = el('div', 'dinfo');
    info.append(
      el('div', 'drarity', rarityName(s.rarity)),
      el('div', 'dname', speciesName(s)),
      el('div', 'dlvl', o.level >= 10 ? `${t('hud.level')} 10 · MAX` : `${t('hud.level')} ${o.level} · ${Math.round((o.exp / expToNext(o.level)) * 100)}% ${t('hud.exp')}`),
    );
    const fx = el('div', 'dfx');
    const bonus = o.bonus ? EFFECT_BY_ID.get(o.bonus) : undefined;
    const effects = bonus ? [...effectsOf(s), bonus] : effectsOf(s);
    if (!effects.length) fx.append(el('div', 'fx none', t('coll.noEffect')));
    for (const e of effects) {
      const row = el('div', 'fx');
      row.append(el('span', 'fx-kind ' + (e.active ? 'a' : 'p'), e.active ? t('coll.active') : t('coll.passive')), el('b', '', effectName(e)), el('span', 'fx-desc', effectDesc(e) + (e.active ? ` (${e.active.cd}s)` : '')));
      if (e === bonus) { row.classList.add('bonus'); row.prepend(el('span', 'fx-kind b', t('coll.bonus'))); }
      fx.appendChild(row);
    }
    const isActive = this.game.save.active === s.id;
    const actions = el('div', 'dactions');
    const favBtn = el('button', 'pill dfav' + (o.fav ? ' on' : ''));
    const favLabel = () => { favBtn.innerHTML = `${STAR}<span>${t(o.fav ? 'coll.unfav' : 'coll.fav')}</span>`; favBtn.classList.toggle('on', !!o.fav); };
    favLabel();
    favBtn.onclick = () => { o.fav = !o.fav; favLabel(); sound.tap(o.fav ? 4 : 1); this.game.persist(); this.build(); };
    const release = el('button', 'pill danger');
    release.textContent = t('coll.release');
    release.disabled = isActive || !!o.fav || this.game.save.koi.length <= 1;
    release.title = release.disabled ? t('coll.releaseLocked') : '';
    release.onclick = () => {
      if (!window.confirm(t('coll.releaseConfirm'))) return;
      this.game.save.koi = this.game.save.koi.filter(k => k !== o);
      this.game.persist();
      sound.chime(false);
      snack(t('coll.released'));
      d.classList.remove('on');
      this.build();
    };
    const swim = el('button', 'pill go');
    swim.textContent = isActive ? t('coll.swimming') : t('coll.swim');
    swim.disabled = isActive;
    swim.onclick = () => { this.game.setActive(s.id); this.game.persist(); sound.chime(true); this.close(); };
    actions.append(favBtn, release);
    d.append(back, pic, info, fx, actions, swim);
    d.classList.add('on');
    anim();
  }
}
