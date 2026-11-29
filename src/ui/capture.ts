import type { CaptureEvent } from '../game/game';
import { renderPortrait } from '../game/game';
import { genomeOf, setRarityVars, rarityName, speciesName } from '../game/koi/catalog';
import { t } from '../i18n';
import { el } from './dom';

/** Slanted capture card that slides in from the right; queues events. */
export class CaptureCard {
  private root = el('div', 'cap');
  private queue: CaptureEvent[] = [];
  private busy = false;
  private portrait = el('canvas');
  private raf = 0;

  constructor(parent: HTMLElement) {
    this.portrait.width = this.portrait.height = Math.max(48, Math.round((46 * (window.devicePixelRatio || 1)) / 2));
    parent.appendChild(this.root);
  }

  push(e: CaptureEvent) {
    this.queue.push(e);
    if (!this.busy) this.next();
  }

  private next() {
    const e = this.queue.shift();
    if (!e) { this.busy = false; return; }
    this.busy = true;
    const s = e.species;
    const r = this.root;
    r.innerHTML = '';
    r.dataset.rarity = String(s.rarity);
    setRarityVars(r, s.rarity);
    const pic = el('div', 'cap-pic');
    pic.appendChild(this.portrait);
    const info = el('div', 'cap-info');
    const top = el('div', 'cap-top');
    top.append(el('span', 'cap-rarity', rarityName(s.rarity)), el('span', 'cap-head', e.isNew ? t('capture.new') : t('capture.dupe')));
    const tags = el('div', 'cap-tags');
    tags.append(el('span', '', `+${e.exp} EXP`));
    if (e.levelsGained) tags.append(el('span', 'up', `${t('capture.levelUp')} ${t('hud.level')} ${e.level}`));
    info.append(top, el('div', 'cap-name', speciesName(s)), tags);
    r.append(pic, info);

    const g = genomeOf(s);
    const t0 = performance.now();
    // the portrait sways gently: ~10 redraws per second is plenty and keeps captures smooth
    let last = -1;
    const anim = () => {
      const now = performance.now();
      if (now - last > 100) { last = now; renderPortrait(this.portrait, g, (now - t0) / 1000); }
      this.raf = requestAnimationFrame(anim);
    };
    cancelAnimationFrame(this.raf);
    anim();

    requestAnimationFrame(() => r.classList.add('on'));
    const dur = 2600 + s.rarity * 300;
    setTimeout(() => {
      r.classList.remove('on');
      setTimeout(() => { cancelAnimationFrame(this.raf); this.next(); }, 550);
    }, dur);
  }
}

/** Soft floating hint line (one-time tips). */
export function hint(text: string) {
  const h = el('div', 'hint', text);
  document.body.appendChild(h);
  requestAnimationFrame(() => h.classList.add('on'));
  setTimeout(() => { h.classList.remove('on'); setTimeout(() => h.remove(), 600); }, 4200);
}
