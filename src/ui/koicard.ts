import { sound } from '../audio/sound';
import { EFFECT_BY_ID, effectDesc, effectName, effectsOf } from '../game/effects';
import { renderPortrait, type Game } from '../game/game';
import { genomeOf, rarityName, setRarityVars, speciesById } from '../game/koi/catalog';
import { expToNext } from '../game/progression';
import { touchKoi, type OwnedKoi } from '../save/save';
import { t, tf } from '../i18n';
import { cbtn, el, ICONS } from './dom';

export const STAR = '<svg viewBox="0 0 24 24" class="ico"><path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/></svg>';

const pop = (b: HTMLElement) => { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); };

/**
 * A koi's card, as in the collection: rarity bar on top, favourite star top-left, level badge
 * top-right, "swimming" pill on the koi you swim with. The portrait is added by the caller (the
 * collection draws them a few per frame). `onFav` runs after the star is toggled.
 */
export function koiCard(game: Game, o: OwnedKoi, onOpen: () => void, onFav?: () => void): HTMLElement {
  const s = speciesById(o.uid);
  const active = game.save.active === s.id;
  const c = el('div', 'kcard' + (active ? ' active' : ''));
  setRarityVars(c, s.rarity);
  c.dataset.rarity = String(s.rarity);
  c.dataset.uid = s.id;
  c.title = rarityName(s.rarity);
  const fav = el('button', 'kfav' + (o.fav ? ' on' : ''), STAR);
  fav.setAttribute('aria-label', t(o.fav ? 'coll.unfav' : 'coll.fav'));
  fav.onclick = e => {
    e.stopPropagation();
    o.fav = !o.fav;
    touchKoi(o);
    fav.classList.toggle('on', !!o.fav);
    fav.setAttribute('aria-label', t(o.fav ? 'coll.unfav' : 'coll.fav'));
    pop(fav);
    sound.tap(o.fav ? 4 : 1);
    game.persist();
    onFav?.();
  };
  c.append(fav, el('span', 'klvl', String(o.level)));
  if (active) c.append(el('span', 'kswim', `<i></i>${t('coll.now')}`));
  c.onclick = () => { sound.tap(2); onOpen(); };
  return c;
}

export interface DetailAction { label: string; disabled?: boolean; run: () => void }

/**
 * A koi's detail sheet (portrait, level, skills, favourite, one action button), sliding up from
 * the bottom of the sheet it lives in: the collection has one, the garden its own.
 */
export class KoiDetail {
  el = el('div', 'coll-detail');
  /** runs after the favourite star is toggled here */
  onFav?: () => void;

  constructor(private game: Game) {}

  get isOpen() { return this.el.classList.contains('on'); }
  close() { this.el.classList.remove('on'); }

  show(o: OwnedKoi, action: DetailAction) {
    const s = speciesById(o.uid);
    const d = this.el;
    d.innerHTML = '';
    setRarityVars(d, s.rarity);
    d.dataset.rarity = String(s.rarity);
    const back = cbtn(ICONS.close, 'sm', 'back');
    back.classList.add('dclose');
    back.onclick = () => { this.close(); sound.tap(1); };
    const pic = el('div', 'dpic');
    const cv = el('canvas'); cv.width = cv.height = Math.max(64, Math.round((96 * (window.devicePixelRatio || 1)) / 2));
    pic.appendChild(cv);
    const g = genomeOf(s);
    const t0 = performance.now();
    let last = -1;
    const anim = () => {
      if (!d.classList.contains('on') || !cv.isConnected) return;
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
      row.append(el('span', 'fx-kind ' + (e.active ? 'a' : 'p'), e.active ? t('coll.active') : t('coll.passive')), el('b', '', effectName(e)), el('span', 'fx-desc', effectDesc(e) + (e.active ? tf('coll.cd', { s: e.active.cd }) : '')));
      fx.appendChild(row);
    }
    // favourite: a plain star icon next to the close button (outline = no, filled = yes)
    const fav = el('button', 'dfavicon' + (o.fav ? ' on' : ''), STAR);
    fav.setAttribute('aria-label', t(o.fav ? 'coll.unfav' : 'coll.fav'));
    fav.onclick = () => {
      o.fav = !o.fav;
      touchKoi(o);
      fav.classList.toggle('on', !!o.fav);
      fav.setAttribute('aria-label', t(o.fav ? 'coll.unfav' : 'coll.fav'));
      pop(fav);
      sound.tap(o.fav ? 4 : 1);
      this.game.persist();
      this.onFav?.();
    };
    const btn = el('button', 'pill go');
    btn.textContent = action.label;
    btn.disabled = !!action.disabled;
    btn.onclick = action.run;
    d.append(back, fav, pic, info, fx, btn);
    d.classList.add('on');
    anim();
  }
}

/** the usual action: swim with this koi (disabled if already swimming with it) */
export function swimAction(game: Game, o: OwnedKoi, after: () => void): DetailAction {
  const on = game.save.active === o.uid;
  return {
    label: on ? t('coll.swimming') : t('coll.swim'),
    disabled: on,
    run: () => { game.setActive(o.uid); game.persist(); sound.chime(true); after(); },
  };
}
