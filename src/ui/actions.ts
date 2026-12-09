import { sound } from '../audio/sound';
import { effectName, type Icon } from '../game/effects';
import type { Game } from '../game/game';
import { onLang } from '../i18n';
import { el } from './dom';

const ICON: Record<Icon, string> = {
  dash: '<path d="M4 12h11M11 6l6 6-6 6M19 6v12"/>',
  blink: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
  warp: '<circle cx="12" cy="12" r="3"/><path d="M12 3a9 9 0 0 1 9 9M12 21a9 9 0 0 1-9-9M21 12a5 5 0 0 1-5 5M3 12a5 5 0 0 1 5-5"/>',
  // hourglass: two symmetric bulbs, a thread of falling sand and a little mound at the bottom
  time: '<path d="M6.5 3h11M6.5 21h11M8 3c0 4.5 4 6 4 9s-4 4.5-4 9M16 3c0 4.5-4 6-4 9s4 4.5 4 9M9.6 19.4c1.6-1.7 3.2-1.7 4.8 0M12 13.6v3"/>',
  lure: '<circle cx="12" cy="12" r="2.5"/><path d="M12 4a8 8 0 1 1-8 8M12 7.5a4.5 4.5 0 1 1-4.5 4.5"/>',
  eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.6"/>',
  calm: '<path d="M3 9c3-3 6 3 9 0s6 3 9 0M3 15c3-3 6 3 9 0s6 3 9 0"/>',
  pulse: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
  summon: '<path d="M12 3l2.4 5.6L20 9.3l-4.3 3.9 1.3 5.8L12 16l-5 3 1.3-5.8L4 9.3l5.6-.7z"/>',
  cloud: '<path d="M7 17h10a4 4 0 0 0 0-8 6 6 0 0 0-11.5 1.5A3.3 3.3 0 0 0 7 17zM9 20l-1 2M13 20l-1 2"/>',
};

/** Circular ability buttons (bottom-right) with a cooldown sweep. */
export class ActionBar {
  root = el('div', 'actions');
  private btns: { b: HTMLButtonElement; ring: HTMLElement; label: HTMLElement }[] = [];

  constructor(parent: HTMLElement, private game: Game) {
    parent.appendChild(this.root);
    game.onActiveChange = () => this.build();
    this.build();
    // the abilities' names follow the language as soon as it changes
    onLang(() => this.btns.forEach((u, i) => { const a = this.game.actives[i]; if (a) u.label.textContent = effectName(a.effect); }));
    const loop = () => { this.tick(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  build() {
    this.root.innerHTML = '';
    this.btns = [];
    this.game.actives.forEach((a, i) => {
      const wrap = el('div', 'act' + (i === 0 ? ' main' : ''));
      const b = el('button', 'cbtn accent act-btn', `<svg viewBox="0 0 24 24" class="ico">${ICON[a.effect.active!.icon]}</svg>`) as HTMLButtonElement;
      const ring = el('div', 'act-cd');
      b.appendChild(ring);
      const label = el('span', 'act-label', effectName(a.effect));
      b.onpointerdown = e => { e.stopPropagation(); this.fire(i); };
      wrap.append(label, b);
      this.root.appendChild(wrap);
      this.btns.push({ b, ring, label });
    });
  }

  fire(i: number) {
    const ok = this.game.useActive(i);
    const btn = this.btns[i]?.b;
    if (!btn) return;
    btn.classList.remove('pop', 'deny');
    void btn.offsetWidth;
    btn.classList.add(ok ? 'pop' : 'deny');
    if (!ok) sound.tap(0);
  }

  /** visual feedback when auto play triggers an ability */
  flash(i: number) {
    const btn = this.btns[i]?.b;
    if (!btn) return;
    btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop');
  }

  private tick() {
    this.game.actives.forEach((a, i) => {
      const u = this.btns[i];
      if (!u) return;
      const f = a.cd > 0 ? a.cd / a.effect.active!.cd : 0;
      u.ring.style.setProperty('--cd', String(f));
      u.b.classList.toggle('cooling', f > 0);
    });
  }

  show(on: boolean) { this.root.classList.toggle('on', on); }
}
