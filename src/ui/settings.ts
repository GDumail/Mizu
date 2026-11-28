import { sound } from '../audio/sound';
import { getLang, onLang, setLang, t, type Lang } from '../i18n';
import { exportCode, importCode, type SaveData } from '../save/save';
import { cbtn, el, ICONS, snack, tx } from './dom';

declare const __APP_VERSION__: string;

export interface SettingsHooks {
  save: () => SaveData;
  apply: () => void;              // settings changed
  replace: (d: SaveData) => void; // import
  reset: () => void;
  close: () => void;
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
  open() { this.build(); this.modal.classList.add('on'); sound.chime(true); }
  close() {
    if (!this.isOpen) return;
    this.modal.classList.remove('on'); sound.chime(false); this.hooks.close();
  }

  private haptic() { if (this.hooks.save().settings.haptics) navigator.vibrate?.(8); }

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

    const foot = el('div', 'foot');
    foot.append(el('span', '', 'Mizu'), el('span', '', `${t('settings.version')} ${__APP_VERSION__}`));
    b.appendChild(foot);
  }
}
