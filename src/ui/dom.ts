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
  gear: '<svg viewBox="0 0 24 24" class="ico"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.6M12 18.6v2.6M21.2 12h-2.6M5.4 12H2.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8M18.5 18.5l-1.8-1.8M7.3 7.3 5.5 5.5"/></svg>',
  grid: '<svg viewBox="0 0 24 24" class="ico"><circle cx="7" cy="7" r="2.6"/><circle cx="17" cy="7" r="2.6"/><circle cx="7" cy="17" r="2.6"/><circle cx="17" cy="17" r="2.6"/></svg>',
  close: '<svg viewBox="0 0 24 24" class="ico"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  plus: '<svg viewBox="0 0 24 24" class="ico"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg viewBox="0 0 24 24" class="ico"><path d="M5 12h14"/></svg>',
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
