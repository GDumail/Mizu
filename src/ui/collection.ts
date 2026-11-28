import { sound } from '../audio/sound';
import { effectDesc, effectName, effectsOf } from '../game/effects';
import { renderPortrait, type Game } from '../game/game';
import { genomeOf, PER_RARITY, RARITIES, RARITY_COLOR, rarityName, SPECIES, speciesName, type Species } from '../game/koi/catalog';
import { expToNext } from '../game/progression';
import { onLang, t } from '../i18n';
import { cbtn, el, ICONS, tx } from './dom';

/** Collection ("Koidex"): rarity tabs, lazily rendered cards, detail sheet with effects. */
export class Collection {
  modal = el('div', 'modal coll');
  private grid = el('div', 'coll-grid');
  private tabs = el('div', 'coll-tabs');
  private detail = el('div', 'coll-detail');
  private count = el('div', 'coll-count');
  private filter = -1;
  private io: IntersectionObserver;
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
    this.io = new IntersectionObserver(entries => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const cv = en.target as HTMLCanvasElement;
        this.io.unobserve(cv);
        const s = SPECIES[Number(cv.dataset.i)];
        renderPortrait(cv, genomeOf(s));
        if (!this.owned(s)) silhouette(cv);
      }
    }, { root: this.grid, rootMargin: '120px' });
    onLang(() => { if (this.isOpen) this.build(); });
  }

  get isOpen() { return this.modal.classList.contains('on'); }
  private owned(s: Species) { return this.game.save.koi.find(k => k.uid === s.id); }

  open() { this.build(); this.modal.classList.add('on'); sound.chime(true); }
  close() {
    if (!this.isOpen) return;
    this.modal.classList.remove('on'); this.detail.classList.remove('on'); sound.chime(false); this.onClose?.();
  }

  private build() {
    const owned = new Set(this.game.save.koi.map(k => k.uid));
    this.count.textContent = `${owned.size} / ${SPECIES.length}`;
    // rarity tabs (circular chips)
    this.tabs.innerHTML = '';
    const all = cbtn('', 'sm' + (this.filter < 0 ? ' sel' : ''));
    all.textContent = '∞';
    all.onclick = () => { this.filter = -1; sound.tap(1); this.build(); };
    this.tabs.appendChild(all);
    RARITIES.forEach((_, r) => {
      const n = SPECIES.filter(s => s.rarity === r && owned.has(s.id)).length;
      const b = cbtn('', 'sm chip' + (this.filter === r ? ' sel' : ''));
      b.style.setProperty('--rc', RARITY_COLOR[r]);
      b.dataset.rarity = String(r);
      b.title = rarityName(r as Species['rarity']);
      b.innerHTML = `<span>${n}</span>`;
      b.onclick = () => { this.filter = r; sound.tap(r); this.build(); };
      this.tabs.appendChild(b);
    });
    if (this.filter >= 0) {
      const lab = el('div', 'coll-tablabel', `${rarityName(this.filter as Species['rarity'])} · ${SPECIES.filter(s => s.rarity === this.filter && owned.has(s.id)).length}/${PER_RARITY}`);
      lab.style.color = RARITY_COLOR[this.filter];
      this.tabs.appendChild(lab);
    }

    this.grid.innerHTML = '';
    const list = SPECIES.filter(s => this.filter < 0 || s.rarity === this.filter);
    for (const s of list) {
      const o = this.owned(s);
      const c = el('button', 'kcard' + (o ? '' : ' unknown') + (this.game.save.active === s.id ? ' active' : ''));
      c.style.setProperty('--rc', RARITY_COLOR[s.rarity]);
      c.dataset.rarity = String(s.rarity);
      const cv = el('canvas');
      cv.width = cv.height = 48;
      cv.dataset.i = String(s.index);
      this.io.observe(cv);
      const pic = el('div', 'kpic'); pic.appendChild(cv);
      c.append(pic, el('div', 'kname', o ? speciesName(s) : '???'), el('div', 'kmeta', o ? `${t('hud.level')} ${o.level}${o.stars ? ' · ' + '★'.repeat(o.stars) : ''}` : '#' + String(s.index + 1).padStart(3, '0')));
      if (o) c.onclick = () => { sound.tap(2); this.showDetail(s); };
      this.grid.appendChild(c);
    }
  }

  private showDetail(s: Species) {
    const o = this.owned(s)!;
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
      el('div', 'dlvl', `${t('hud.level')} ${o.level} · ${Math.round((o.exp / expToNext(o.level)) * 100)}% ${t('hud.exp')}${o.stars ? ' · ' + '★'.repeat(o.stars) : ''}`),
    );
    const fx = el('div', 'dfx');
    const effects = effectsOf(s);
    if (!effects.length) fx.append(el('div', 'fx none', t('coll.noEffect')));
    for (const e of effects) {
      const row = el('div', 'fx');
      row.append(el('span', 'fx-kind ' + (e.active ? 'a' : 'p'), e.active ? t('coll.active') : t('coll.passive')), el('b', '', effectName(e)), el('span', 'fx-desc', effectDesc(e) + (e.active ? ` (${e.active.cd}s)` : '')));
      fx.appendChild(row);
    }
    const swim = el('button', 'pill go');
    const isActive = this.game.save.active === s.id;
    swim.textContent = isActive ? t('coll.swimming') : t('coll.swim');
    swim.disabled = isActive;
    swim.onclick = () => {
      this.game.setActive(s.id);
      this.game.persist();
      sound.chime(true);
      this.close();
    };
    d.append(back, pic, info, fx, swim);
    d.classList.add('on');
    anim();
  }
}

/** Turns a rendered portrait into a dark silhouette for undiscovered koi. */
function silhouette(cv: HTMLCanvasElement) {
  const c = cv.getContext('2d')!;
  c.globalCompositeOperation = 'source-in';
  c.fillStyle = 'rgba(27,39,45,0.55)';
  c.fillRect(0, 0, cv.width, cv.height);
  c.globalCompositeOperation = 'source-over';
}
