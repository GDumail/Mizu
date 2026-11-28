import type { CaptureEvent } from '../game/game';
import { renderPortrait } from '../game/game';
import { genomeOf, RARITY_COLOR, rarityName, speciesName } from '../game/koi/catalog';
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
    this.portrait.width = this.portrait.height = 64;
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
    r.style.setProperty('--rc', RARITY_COLOR[s.rarity]);
    const band = el('div', 'cap-band');
    band.append(el('span', 'cap-rarity', rarityName(s.rarity)), el('span', 'cap-head', e.isNew ? t('capture.new') : t('capture.dupe')));
    const body = el('div', 'cap-body');
    const pic = el('div', 'cap-pic');
    pic.appendChild(this.portrait);
    const info = el('div', 'cap-info');
    info.append(el('div', 'cap-name', speciesName(s)));
    if (!e.isNew) info.append(el('div', 'cap-stars', '★'.repeat(e.stars) + '<i>' + '★'.repeat(5 - e.stars) + '</i>'));
    const tags = el('div', 'cap-tags');
    tags.append(el('span', 'cap-pill', `+${e.exp} EXP`));
    if (e.levelsGained) tags.append(el('span', 'cap-pill up', `${t('capture.levelUp')} ${t('hud.level')} ${e.level}`));
    info.append(tags);
    body.append(pic, info);
    r.append(band, body);

    const g = genomeOf(s);
    const t0 = performance.now();
    const anim = () => {
      renderPortrait(this.portrait, g, (performance.now() - t0) / 1000);
      this.raf = requestAnimationFrame(anim);
    };
    cancelAnimationFrame(this.raf);
    anim();

    requestAnimationFrame(() => r.classList.add('on'));
    const dur = 3200 + s.rarity * 400;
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
