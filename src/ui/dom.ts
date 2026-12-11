import { onLang, t, type Key } from '../i18n';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

/** Text node bound to an i18n key (updates when the language changes). */
export function tx(k: Key, tag: keyof HTMLElementTagNameMap = 'span', cls = ''): HTMLElement {
  const e = el(tag, cls);
  onLang(() => { e.textContent = t(k); });
  return e;
}

/** Custom thick, rounded-stroke icons. */
export const ICONS = {
  menu: '<svg viewBox="0 0 24 24" class="ico"><path d="M5 7h14M5 12h14M5 17h14"/></svg>',
  auto: '<svg viewBox="0 0 24 24" class="ico"><path d="M10 8.5v7l5.5-3.5z" fill="currentColor"/><path d="M19 7.5A8 8 0 1 0 20 12"/><path d="M19.5 3.5v4h-4"/></svg>',
  grid: '<svg viewBox="0 0 24 24" class="ico"><circle cx="7" cy="7" r="2.6"/><circle cx="17" cy="7" r="2.6"/><circle cx="7" cy="17" r="2.6"/><circle cx="17" cy="17" r="2.6"/></svg>',
  close: '<svg viewBox="0 0 24 24" class="ico"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  firework: '<svg viewBox="0 0 24 24" class="ico"><defs><linearGradient id="fw-grad" gradientUnits="userSpaceOnUse" x1="4" y1="4" x2="20" y2="20"><stop offset="0" stop-color="#ff6b8a"/><stop offset=".5" stop-color="#ffc24d"/><stop offset="1" stop-color="#6bb8ff"/></linearGradient></defs><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9 18 18M6 18l2.1-2.1M15.9 8.1 18 6"/><circle cx="12" cy="12" r="1.8" fill="url(#fw-grad)"/></svg>',
  lotus: '<svg viewBox="0 0 24 24" class="ico"><path d="M12 19c-4.2 0-7.4-2.6-8.4-6.2 3.1.2 5.8 1.7 8.4 4.3 2.6-2.6 5.3-4.1 8.4-4.3-1 3.6-4.2 6.2-8.4 6.2z"/><path d="M12 17c-2-2.3-2.8-5-2.2-8.6 1 .7 1.7 1.5 2.2 2.4.5-.9 1.2-1.7 2.2-2.4.6 3.6-.2 6.3-2.2 8.6z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" class="ico"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg viewBox="0 0 24 24" class="ico"><path d="M5 12h14"/></svg>',
  left: '<svg viewBox="0 0 24 24" class="ico"><path d="M14.5 6l-6 6 6 6"/></svg>',
  right: '<svg viewBox="0 0 24 24" class="ico"><path d="M9.5 6l6 6-6 6"/></svg>',
  up: '<svg viewBox="0 0 24 24" class="ico"><path d="M6 14.5l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" class="ico"><path d="M6 9.5l6 6 6-6"/></svg>',
  music: '<svg viewBox="0 0 24 24" class="ico"><path d="M9 17V6.5l10-2.5v11"/><circle cx="6.5" cy="17" r="2.5"/><circle cx="16.5" cy="15" r="2.5"/></svg>',
  sound: '<svg viewBox="0 0 24 24" class="ico"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
};

export function cbtn(icon: string, cls = '', label = ''): HTMLButtonElement {
  const b = el('button', 'cbtn ' + cls, icon);
  if (label) b.setAttribute('aria-label', label);
  return b;
}

let snackTimer = 0;
export function snack(msg: string) {
  let s = document.querySelector<HTMLDivElement>('.snack');
  if (!s) { s = el('div', 'snack'); document.body.appendChild(s); }
  s.textContent = msg;
  s.classList.add('on');
  clearTimeout(snackTimer);
  snackTimer = window.setTimeout(() => s!.classList.remove('on'), 2200);
}
