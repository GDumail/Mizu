import { TAU } from '../core/math';
import type { Environment } from '../game/world/environment';
import { rarityName, setRarityVars, type Species } from '../game/koi/catalog';
import { t, onLang, type Key } from '../i18n';
import { cbtn, el, ICONS, tx } from './dom';

export class Hud {
  root = el('div', 'hud');
  private name = el('div', 'koi-name');
  private lvl = el('b');
  private expFill = el('div');
  private envEl!: HTMLElement;
  private dial: HTMLCanvasElement = el('canvas', 'dial');
  portrait: HTMLCanvasElement = el('canvas');
  btnSettings = cbtn(ICONS.menu, '', 'settings');
  btnCollection = cbtn(ICONS.grid, '', 'collection');
  btnGarden = cbtn(ICONS.lotus, '', 'garden');
  btnAuto = cbtn(ICONS.auto, 'autobtn', 'auto play');
  private lastEnv = '';
  private toastEl = el('div', 'toast');
  private toastTimer = 0;
  private breathEl = el('div', 'breath');
  private breathWord = '';
  private toastTok = 0;
  private species: Species | null = null;
  private starsEl = el('span', 'stars');
  card!: HTMLElement;

  constructor(parent: HTMLElement) {
    // koi card (tilted toward the scene)
    const card = this.card = el('div', 'koi-card tilt-l');
    const portrait = el('div', 'portrait');
    this.portrait.width = this.portrait.height = Math.max(48, Math.round((58 * (window.devicePixelRatio || 1)) / 2));
    portrait.appendChild(this.portrait);
    const meta = el('div', 'meta');
    const tag = el('div', 'tag');
    tag.append(this.starsEl);
    const row = el('div', 'lvl-row');
    const lv = el('div', 'lvl');
    lv.append(tx('hud.level'), this.lvl);
    const exp = el('div', 'exp');
    exp.appendChild(this.expFill);
    row.append(lv, exp);
    meta.append(tag, this.name, row);
    card.append(portrait, meta);

    const tr = el('div', 'top-right tilt-r');
    tr.append(this.btnAuto, this.btnGarden, this.btnCollection, this.btnSettings);

    // season dial alone: icon, ring and progress marker, no panel and no text
    const env = this.envEl = el('div', 'env-card tilt-l');
    this.dial.width = this.dial.height = 112;
    env.appendChild(this.dial);

    this.root.append(card, tr, env);
    this.toastEl.appendChild(el('div', 'band', '<div class="small"></div><div class="big"></div>'));
    parent.append(this.root, this.toastEl, this.breathEl);
    onLang(() => { this.lastEnv = ''; this.renderKoi(); });
  }

  show(on: boolean) { this.root.classList.toggle('on', on); }

  setKoi(species: Species, level: number, expFrac: number, stars: number) {
    this.species = species;
    this.lvl.textContent = String(level);
    this.card.classList.toggle('max', level >= 10);
    this.expFill.style.transform = `scaleX(${expFrac.toFixed(4)})`;
    this.starsEl.textContent = stars ? '★'.repeat(stars) : '';
    this.renderKoi();
  }

  private renderKoi() {
    const s = this.species;
    if (!s) return;
    // no koi names: the rarity is the title
    this.name.textContent = rarityName(s.rarity);
    this.card.dataset.rarity = String(s.rarity);
    setRarityVars(this.card, s.rarity);
  }

  /** meditation's breathing guide: `k` how deep the meditation is, `inhale` which half of the breath */
  breath(k: number, inhale: boolean) {
    this.breathEl.style.opacity = (k * 0.9).toFixed(3);
    const word = t(inhale ? 'med.in' : 'med.out');
    if (word !== this.breathWord) { this.breathWord = word; this.breathEl.textContent = word; }
  }

  toast(small: string, big: string) {
    const b = this.toastEl.querySelector('.band') as HTMLElement;
    const sm = b.querySelector('.small') as HTMLElement, bg = b.querySelector('.big') as HTMLElement;
    const tok = ++this.toastTok;
    if (!this.toastEl.classList.contains('on')) {
      sm.textContent = small; bg.textContent = big;
    } else {
      // already showing: roll the old words up and out, then the new ones in, while the band
      // smoothly resizes to the new text (no snap)
      const ease = 'cubic-bezier(.22,1,.36,1)';
      const out = [sm, bg].map(p => p.animate([{ opacity: 0, transform: 'translateY(-40%)' }], { duration: 150, easing: 'ease-in', fill: 'forwards' }));
      void Promise.all(out.map(a => a.finished.catch(() => undefined))).then(() => {
        if (tok !== this.toastTok) return;
        const w0 = b.getBoundingClientRect().width;
        sm.textContent = small; bg.textContent = big;
        const w1 = b.getBoundingClientRect().width;
        out.forEach(a => a.cancel());
        if (Math.abs(w1 - w0) > 1) b.animate([{ width: w0 + 'px' }, { width: w1 + 'px' }], { duration: 320, easing: ease });
        [sm, bg].forEach((p, i) => p.animate([{ opacity: 0, transform: 'translateY(40%)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: i * 50, easing: ease, fill: 'backwards' }));
      });
    }
    this.toastEl.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('on'), 3800);
  }

  updateEnv(env: Environment) {
    const s = env.seasonBlend > 0.5 ? env.seasonNext : env.season;
    const d = env.dayT;
    const tod: Key = d < 0.2 || d > 0.85 ? 'time.night' : d < 0.3 ? 'time.dawn' : d < 0.72 ? 'time.day' : 'time.dusk';
    const key = s + env.weatherKind + tod;
    if (key !== this.lastEnv) {
      this.lastEnv = key;
      // the text is no longer displayed, but stays available to screen readers / tooltips
      const label = `${t(('season.' + s) as Key)} · ${t(('weather.' + env.weatherKind) as Key)} · ${t(tod)}`;
      this.envEl.title = label;
      this.envEl.setAttribute('aria-label', label);
    }
    this.drawDial(env);
  }

  private drawDial(env: Environment) {
    const c = this.dial.getContext('2d')!;
    const S = 96, R = 40;
    c.setTransform(this.dial.width / S, 0, 0, this.dial.height / S, 0, 0);
    c.clearRect(0, 0, S, S);
    const cols = ['#f4a7bb', '#7ccf7f', '#ef9a48', '#a9cfe3'];
    // ring: faint full year, bright current season up to the marker
    c.lineCap = 'butt';
    c.lineWidth = 11;
    c.strokeStyle = 'rgba(247,249,248,0.9)';
    c.beginPath(); c.arc(S / 2, S / 2, R, 0, TAU); c.stroke();
    c.lineWidth = 7;
    for (let i = 0; i < 4; i++) {
      c.strokeStyle = cols[i];
      c.globalAlpha = 0.45;
      c.beginPath(); c.arc(S / 2, S / 2, R, -Math.PI / 2 + (i / 4) * TAU + 0.07, -Math.PI / 2 + ((i + 1) / 4) * TAU - 0.07); c.stroke();
    }
    c.globalAlpha = 1;
    const a = -Math.PI / 2 + env.yearT * TAU;
    const si = Math.floor(env.yearT * 4);
    c.strokeStyle = cols[si];
    c.beginPath(); c.arc(S / 2, S / 2, R, -Math.PI / 2 + (si / 4) * TAU + 0.07, a); c.stroke();
    // season icon in the centre
    const season = env.seasonBlend > 0.5 ? (si + 1) % 4 : si;
    const g = c.createRadialGradient(S / 2 - 8, S / 2 - 10, 2, S / 2, S / 2, 27);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, cols[season]);
    c.fillStyle = g;
    c.beginPath(); c.arc(S / 2, S / 2, 27, 0, TAU); c.fill();
    seasonIcon(c, season, S / 2, S / 2);
    // marker
    const mx = S / 2 + Math.cos(a) * R, my = S / 2 + Math.sin(a) * R;
    c.fillStyle = '#1b272d';
    c.beginPath(); c.arc(mx, my, 7.5, 0, TAU); c.fill();
    c.fillStyle = '#f7f9f8';
    c.beginPath(); c.arc(mx, my, 3.2, 0, TAU); c.fill();
  }

}

/** Simple bold pictograms: sakura (spring), sun (summer), maple leaf (autumn), snowflake (winter). */
function seasonIcon(c: CanvasRenderingContext2D, season: number, x: number, y: number) {
  c.save();
  c.translate(x, y);
  c.strokeStyle = '#1b272d';
  c.fillStyle = '#1b272d';
  c.lineWidth = 3.2;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (season === 0) {
    for (let i = 0; i < 5; i++) {
      c.save(); c.rotate((i / 5) * TAU);
      c.beginPath(); c.ellipse(0, -9, 5, 8, 0, 0, TAU); c.fill();
      c.restore();
    }
    c.fillStyle = '#ffd6e2'; c.beginPath(); c.arc(0, 0, 4, 0, TAU); c.fill();
  } else if (season === 1) {
    c.beginPath(); c.arc(0, 0, 7.5, 0, TAU); c.fill();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      c.beginPath(); c.moveTo(Math.cos(a) * 12, Math.sin(a) * 12); c.lineTo(Math.cos(a) * 17, Math.sin(a) * 17); c.stroke();
    }
  } else if (season === 2) {
    c.beginPath();
    const pts = [[0, -17], [4, -8], [12, -11], [9, -2], [16, 2], [7, 4], [8, 12], [0, 7], [-8, 12], [-7, 4], [-16, 2], [-9, -2], [-12, -11], [-4, -8]];
    pts.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py)));
    c.closePath(); c.fill();
    c.beginPath(); c.moveTo(0, 7); c.lineTo(0, 17); c.stroke();
  } else {
    for (let i = 0; i < 6; i++) {
      c.save(); c.rotate((i / 6) * TAU);
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -16); c.moveTo(0, -10); c.lineTo(-4, -14); c.moveTo(0, -10); c.lineTo(4, -14); c.stroke();
      c.restore();
    }
  }
  c.restore();
}
