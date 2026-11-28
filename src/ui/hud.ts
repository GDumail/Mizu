import { TAU } from '../core/math';
import type { Environment } from '../game/world/environment';
import { rarityName, RARITY_COLOR, speciesName, type Species } from '../game/koi/catalog';
import { t, onLang, type Key } from '../i18n';
import { cbtn, el, ICONS, tx } from './dom';

export class Hud {
  root = el('div', 'hud');
  private name = el('div', 'koi-name');
  private lvl = el('b');
  private expFill = el('div');
  private season = el('div', 'season');
  private weather = el('div', 'weather');
  private dial: HTMLCanvasElement = el('canvas', 'dial');
  portrait: HTMLCanvasElement = el('canvas');
  btnSettings = cbtn(ICONS.gear, '', 'settings');
  btnCollection = cbtn(ICONS.grid, '', 'collection');
  private lastEnv = '';
  private toastEl = el('div', 'toast');
  private toastTimer = 0;
  private species: Species | null = null;
  private rarityEl = el('span', 'rarity');
  private starsEl = el('span', 'stars');
  card!: HTMLElement;

  constructor(parent: HTMLElement) {
    // koi card (tilted toward the scene)
    const card = this.card = el('div', 'koi-card tilt-l');
    const portrait = el('div', 'portrait');
    this.portrait.width = this.portrait.height = 48;
    portrait.appendChild(this.portrait);
    const meta = el('div', 'meta');
    const tag = el('div', 'tag');
    tag.append(el('i'), this.rarityEl, this.starsEl);
    const row = el('div', 'lvl-row');
    const lv = el('div', 'lvl');
    lv.append(tx('hud.level'), this.lvl);
    const exp = el('div', 'exp');
    exp.appendChild(this.expFill);
    row.append(lv, exp);
    meta.append(tag, this.name, row);
    card.append(portrait, meta);

    const tr = el('div', 'top-right tilt-r');
    tr.append(this.btnCollection, this.btnSettings);

    const env = el('div', 'env-card tilt-l');
    this.dial.width = this.dial.height = 96;
    const txt = el('div');
    txt.append(this.season, this.weather);
    env.append(this.dial, txt);

    this.root.append(card, tr, env);
    this.toastEl.appendChild(el('div', 'band', '<div class="small"></div><div class="big"></div>'));
    parent.append(this.root, this.toastEl);
    onLang(() => { this.lastEnv = ''; this.renderKoi(); });
  }

  show(on: boolean) { this.root.classList.toggle('on', on); }

  setKoi(species: Species, level: number, expFrac: number, stars: number) {
    this.species = species;
    this.lvl.textContent = String(level);
    this.expFill.style.width = (expFrac * 100).toFixed(1) + '%';
    this.starsEl.textContent = stars ? '★'.repeat(stars) : '';
    this.renderKoi();
  }

  private renderKoi() {
    const s = this.species;
    if (!s) return;
    this.name.textContent = speciesName(s);
    this.rarityEl.textContent = rarityName(s.rarity);
    this.card.dataset.rarity = String(s.rarity);
    this.card.style.setProperty('--rc', RARITY_COLOR[s.rarity]);
  }

  toast(small: string, big: string) {
    const b = this.toastEl.querySelector('.band')!;
    b.querySelector('.small')!.textContent = small;
    b.querySelector('.big')!.textContent = big;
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
      this.season.textContent = t(('season.' + s) as Key);
      this.weather.textContent = `${t(('weather.' + env.weatherKind) as Key)} · ${t(tod)}`;
    }
    this.drawDial(env);
  }

  private drawDial(env: Environment) {
    const c = this.dial.getContext('2d')!;
    const S = 96, R = 40;
    c.clearRect(0, 0, S, S);
    const cols = ['#f4a7bb', '#6fbf73', '#e3913f', '#9fc3d6'];
    c.lineWidth = 9;
    c.lineCap = 'butt';
    for (let i = 0; i < 4; i++) {
      c.strokeStyle = cols[i];
      c.globalAlpha = 0.35;
      c.beginPath(); c.arc(S / 2, S / 2, R, -Math.PI / 2 + (i / 4) * TAU + 0.06, -Math.PI / 2 + ((i + 1) / 4) * TAU - 0.06); c.stroke();
    }
    c.globalAlpha = 1;
    const a = -Math.PI / 2 + env.yearT * TAU;
    const si = Math.floor(env.yearT * 4);
    c.strokeStyle = cols[si];
    c.beginPath(); c.arc(S / 2, S / 2, R, -Math.PI / 2 + (si / 4) * TAU + 0.06, a); c.stroke();
    // day/night core
    const day = env.daylight;
    const g = c.createRadialGradient(S / 2 - 8, S / 2 - 8, 2, S / 2, S / 2, 26);
    g.addColorStop(0, day > 0.5 ? '#ffe9a8' : '#c8d4f0');
    g.addColorStop(1, day > 0.5 ? '#f3b24a' : '#4c5f8f');
    c.fillStyle = g;
    c.beginPath(); c.arc(S / 2, S / 2, 24, 0, TAU); c.fill();
    if (day <= 0.5) { c.fillStyle = '#4c5f8f'; c.beginPath(); c.arc(S / 2 + 9, S / 2 - 7, 19, 0, TAU); c.fill(); }
    // marker
    c.fillStyle = '#1b272d';
    c.beginPath(); c.arc(S / 2 + Math.cos(a) * R, S / 2 + Math.sin(a) * R, 7, 0, TAU); c.fill();
    c.fillStyle = '#f7f9f8';
    c.beginPath(); c.arc(S / 2 + Math.cos(a) * R, S / 2 + Math.sin(a) * R, 3, 0, TAU); c.fill();
  }
}
