import { WALLPAPER } from '../wallpaper';
import { sound } from '../audio/sound';
import { WEATHERS, type WeatherKind } from '../game/world/environment';
import { getLang, onLang, setLang, t, type Key, type Lang } from '../i18n';
import { exportCode, importCode, type SaveData } from '../save/save';
import { cbtn, el, ICONS, snack, tx } from './dom';
import { haptic } from '../core/haptics';
import { BIOMES } from '../game/world/biomes';
import { exportDiag } from '../core/diag';

declare const __APP_VERSION__: string;

export interface SettingsHooks {
  save: () => SaveData;
  apply: () => void;              // settings changed
  replace: (d: SaveData) => void; // import
  reset: () => void;
  close: () => void;
  bench: () => void;              // starts the benchmark tour
}

function slider(value: number, onChange: (v: number) => void, onRelease: () => void): HTMLElement {
  const s = el('div', 'slider', '<div class="track"><div class="fill"></div></div><div class="thumb"></div>');
  const fill = s.querySelector<HTMLElement>('.fill')!, thumb = s.querySelector<HTMLElement>('.thumb')!;
  const set = (v: number) => { fill.style.width = v * 100 + '%'; thumb.style.left = v * 100 + '%'; };
  set(value);
  let drag = false;
  const at = (e: PointerEvent) => {
    const r = s.getBoundingClientRect();
    const v = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    set(v); onChange(v);
  };
  s.addEventListener('pointerdown', e => { drag = true; s.setPointerCapture(e.pointerId); at(e); });
  s.addEventListener('pointermove', e => drag && at(e));
  s.addEventListener('pointerup', () => { drag = false; onRelease(); });
  return s;
}

export class SettingsPanel {
  modal = el('div', 'modal');
  private body = el('div', 'body');

  constructor(parent: HTMLElement, private hooks: SettingsHooks) {
    const sheet = el('div', 'sheet');
    const head = el('header');
    const close = cbtn(ICONS.close, 'sm', 'close');
    close.onclick = () => this.close();
    head.append(tx('menu.settings', 'h2'), close);
    sheet.append(head, this.body);
    this.modal.appendChild(sheet);
    this.modal.addEventListener('pointerdown', e => { if (e.target === this.modal) this.close(); });
    parent.appendChild(this.modal);
    onLang(() => { if (this.isOpen) this.smoothBuild(); });
  }

  get isOpen() { return this.modal.classList.contains('on'); }
  open() { this.build(); this.modal.classList.add('on'); sound.menu(true); }
  close() {
    if (!this.isOpen) return;
    this.modal.classList.remove('on'); sound.menu(false); this.hooks.close();
  }

  private haptic() { if (this.hooks.save().settings.haptics) haptic('tick'); }

  /**
   * Rebuilds the panel without any snap: the sheet height glides from the old layout to the new one
   * (FLIP) while the content cross-fades, so a longer word in another language never jolts the page.
   */
  private smoothBuild() {
    const b = this.body;
    const h0 = b.getBoundingClientRect().height;
    this.build();
    const h1 = b.getBoundingClientRect().height;
    b.getAnimations().forEach(a => a.cancel());
    if (Math.abs(h1 - h0) > 0.5) {
      b.animate([{ height: h0 + 'px', overflow: 'hidden' }, { height: h1 + 'px', overflow: 'hidden' }], { duration: 380, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
    for (const sec of Array.from(b.children) as HTMLElement[]) {
      sec.animate([{ opacity: 0.25, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
    }
  }

  private build() {
    const d = this.hooks.save();
    const st = d.settings;
    const b = this.body;
    b.innerHTML = '';
    const sec = (k: Parameters<typeof tx>[0]) => {
      const s = el('div', 'sec');
      const tg = el('div', 'tag'); tg.append(el('i'), tx(k));
      s.appendChild(tg); b.appendChild(s); return s;
    };
    const row = (s: HTMLElement, k: Parameters<typeof tx>[0], ctrl: HTMLElement) => {
      const r = el('div', 'row'); r.append(tx(k, 'label'), ctrl); s.appendChild(r);
    };

    // language
    const lang = sec('settings.language');
    const seg = el('div', 'seg');
    (['fr', 'en'] as Lang[]).forEach((l, i) => {
      const btn = cbtn('', getLang() === l ? 'sel' : '');
      btn.textContent = l.toUpperCase();
      btn.onclick = () => { st.lang = l; setLang(l); this.hooks.apply(); sound.tap(i + 2); this.haptic(); };
      seg.appendChild(btn);
    });
    const lr = el('div', 'row'); lr.append(el('label', '', getLang() === 'fr' ? 'Français' : 'English'), seg); lang.appendChild(lr);

    // audio
    const au = sec('settings.audio');
    const vol = (k: 'music' | 'sfx' | 'ambience', label: Parameters<typeof tx>[0], step: number) =>
      row(au, label, slider(st[k], v => { st[k] = v; this.hooks.apply(); }, () => { sound.tap(step); this.haptic(); }));
    vol('music', 'settings.music', 1);
    vol('sfx', 'settings.sfx', 2);
    vol('ambience', 'settings.ambience', 3);

    // display
    const dp = sec('settings.display');
    const hp = el('div', 'seg');
    [true, false].forEach((on, i) => {
      const btn = cbtn('', st.haptics === on ? 'sel' : '');
      btn.textContent = t(on ? 'on' : 'off');
      btn.onclick = () => { st.haptics = on; this.hooks.apply(); this.smoothBuild(); sound.tap(i + 2); this.haptic(); };
      hp.appendChild(btn);
    });
    row(dp, 'settings.haptics', hp);
    // the koi's card in the top left corner (hidden by default on the desktop wallpaper)
    const kc = el('div', 'seg');
    [true, false].forEach((on, i) => {
      const btn = cbtn('', (st.koiCard ?? !WALLPAPER) === on ? 'sel' : '');
      btn.textContent = t(on ? 'on' : 'off');
      btn.onclick = () => { st.koiCard = on; this.hooks.apply(); this.smoothBuild(); sound.tap(i + 2); this.haptic(); };
      kc.appendChild(btn);
    });
    row(dp, 'settings.koiCard', kc);
    // frame rate: as fast as the screen goes, or held at 60 (lighter on the battery)
    const fr = el('div', 'seg');
    [false, true].forEach((on, i) => {
      const btn = cbtn('', !!st.fps60 === on ? 'sel' : '');
      btn.textContent = on ? '60' : t('settings.fpsMax');
      btn.onclick = () => { st.fps60 = on; this.hooks.apply(); this.smoothBuild(); sound.tap(i + 2); this.haptic(); };
      fr.appendChild(btn);
    });
    row(dp, 'settings.fps', fr);

    // world: lock season / weather / time of day
    const wd = sec('settings.world');
    const SEASON_KEYS = ['season.spring', 'season.summer', 'season.autumn', 'season.winter'] as const;
    const TIME_KEYS = ['time.dawn', 'time.day', 'time.dusk', 'time.night', 'time.real'] as const;
    const WEATHER_KEYS = Object.keys(WEATHERS) as WeatherKind[];
    const picker = (count: number, get: () => number, set: (i: number) => void, label: (i: number) => string) => {
      const box = el('div', 'stepper');
      const prev = cbtn(ICONS.left, 'sm'), next = cbtn(ICONS.right, 'sm');
      const val = el('div', 'val');
      const show = () => { const i = get(); val.textContent = i < 0 ? t('settings.auto') : label(i); val.classList.toggle('auto', i < 0); };
      const step = (d: number) => {
        // cycle: auto → option 0 … option n-1 → auto
        let i = get() + d;
        if (i >= count) i = -1; if (i < -1) i = count - 1;
        set(i); show(); this.hooks.apply(); sound.tap(d > 0 ? 3 : 1); this.haptic();
        val.animate([{ opacity: 0.2, transform: `translateX(${d * 6}px)` }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
      };
      prev.onclick = () => step(-1); next.onclick = () => step(1);
      show();
      box.append(prev, val, next);
      return box;
    };
    row(wd, 'settings.lockSeason', picker(4, () => st.lockSeason ?? -1, i => { st.lockSeason = i; }, i => t(SEASON_KEYS[i])));
    row(wd, 'settings.lockWeather', picker(WEATHER_KEYS.length, () => WEATHER_KEYS.indexOf((st.lockWeather ?? '') as WeatherKind), i => { st.lockWeather = i < 0 ? '' : WEATHER_KEYS[i]; }, i => t(('weather.' + WEATHER_KEYS[i]) as Key)));
    row(wd, 'settings.lockTime', picker(TIME_KEYS.length, () => st.lockTime ?? -1, i => { st.lockTime = i; }, i => t(TIME_KEYS[i])));

    // zen statistics (not on the desktop wallpaper)
    if (!WALLPAPER) {
      const ss = sec('settings.stats');
      const known = new Set<string>(BIOMES);
      const S = d.stats ?? { dist: 0, caught: 0, born: 0, med: 0, medBest: 0, jets: 0, biomes: [], byBiome: {} };
      const dur = (sec: number) => { const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60); return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`; };
      const metres = S.dist / 40;
      const tiles: [Key, string][] = [
        ['stats.time', dur(d.playTime)],
        ['stats.dist', metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`],
        ['stats.caught', String(S.caught)],
        ['stats.collection', String(d.koi.length)],
        ['stats.born', String(S.born)],
        ['stats.med', dur(S.med)],
        ['stats.medBest', S.medBest >= 60 ? dur(S.medBest) : `${Math.round(S.medBest)} s`],
        ['stats.jets', String(S.jets)],
        ['stats.biomes', `${S.biomes.filter(b => known.has(b)).length} / ${BIOMES.length}`],
      ];
      const grid = el('div', 'stats');
      for (const [k, v] of tiles) { const tl = el('div', 'stat'); tl.append(el('b', '', v), tx(k, 'span')); grid.appendChild(tl); }
      ss.appendChild(grid);
      const by = Object.entries(S.byBiome).filter(([b]) => known.has(b)).sort((a, b) => b[1] - a[1]).slice(0, 6);
      if (by.length) {
        const top = by[0][1];
        const bars = el('div', 'stat-bars');
        bars.appendChild(tx('stats.byBiome', 'div', 'stat-sub'));
        for (const [b, n] of by) {
          const r = el('div', 'stat-bar');
          r.append(el('span', '', t(('biome.' + b) as Key)), el('i', '', `<em style="transform:scaleX(${(n / top).toFixed(3)})"></em>`), el('b', '', String(n)));
          bars.appendChild(r);
        }
        ss.appendChild(bars);
      }
    }

    // diagnostics and save data: not on the desktop wallpaper (a save comes in from the panel there)
    if (!WALLPAPER) this.tools(sec);

    const foot = el('div', 'foot');
    foot.append(el('span', '', 'Mizu'), el('span', '', `${t('settings.version')} ${__APP_VERSION__}`));
    b.appendChild(foot);
  }

  private tools(sec: (k: Key) => HTMLElement) {
    // diagnostics: the journal of how the game runs, to send when something feels wrong
    const dg = sec('settings.diag');
    dg.appendChild(tx('settings.diagText', 'p', 'diag-note'));
    const dbtns = el('div', 'btns one');
    const dx = el('button', 'pill'); dx.append(tx('settings.diagExport'));
    dx.onclick = async () => {
      sound.tap(2); this.haptic();
      dx.disabled = true;
      const how = await exportDiag();
      dx.disabled = false;
      snack(t(('diag.' + how) as Key));
    };
    dbtns.appendChild(dx);
    dg.appendChild(dbtns);
    dg.appendChild(tx('settings.benchText', 'p', 'diag-note bench-note'));
    const bbtns = el('div', 'btns one');
    const bx = el('button', 'pill'); bx.append(tx('settings.bench'));
    bx.onclick = () => { sound.tap(4); this.haptic(); this.hooks.bench(); };
    bbtns.appendChild(bx);
    dg.appendChild(bbtns);

    // save data
    const sv = sec('settings.save');
    const btns = el('div', 'btns');
    const ex = el('button', 'pill'); ex.append(tx('settings.export'));
    ex.onclick = async () => {
      const code = exportCode(this.hooks.save());
      try { await navigator.clipboard.writeText(code); snack(t('settings.exported')); }
      catch { window.prompt(t('settings.export'), code); }
      sound.tap(2);
    };
    const im = el('button', 'pill'); im.append(tx('settings.import'));
    im.onclick = () => {
      const code = window.prompt(t('settings.importPrompt'));
      if (!code) return;
      const data = importCode(code);
      if (!data) { snack(t('settings.importFail')); return; }
      this.hooks.replace(data); snack(t('settings.imported')); this.build();
    };
    const rs = el('button', 'pill danger'); rs.append(tx('settings.reset'));
    rs.onclick = () => { if (window.confirm(t('settings.resetConfirm'))) { this.hooks.reset(); this.build(); } };
    btns.append(ex, im, rs);
    sv.appendChild(btns);
  }
}
