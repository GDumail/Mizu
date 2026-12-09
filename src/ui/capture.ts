import type { CaptureEvent } from '../game/game';
import { renderPortrait } from '../game/game';
import { genomeOf, setRarityVars, rarityName } from '../game/koi/catalog';
import { t } from '../i18n';
import { el } from './dom';

/** Capture banner: the zone banner's design mirrored on the right edge; queues events. */
export class CaptureCard {
  private root = el('div', 'capt');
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
    const band = el('div', 'band');
    const txt = el('div', 'txt');
    const small = el('div', 'small');
    if (e.born) small.append(el('span', 'up', t('garden.born')));
    else small.append(el('span', '', e.isNew ? t('capture.new') : t('capture.dupe')), el('span', 'dot', '·'), el('span', '', `+${e.exp} ${t('hud.exp')}`));
    if (e.levelsGained) small.append(el('span', 'dot', '·'), el('span', 'up', `${t('capture.levelUp')} ${t('hud.level')} ${e.level}`));
    txt.append(small, el('div', 'big', rarityName(s.rarity)));
    const pic = el('div', 'cap-pic');
    pic.appendChild(this.portrait);
    band.append(txt, pic);
    r.append(band);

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
