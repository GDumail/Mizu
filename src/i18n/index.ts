import { en, type Key } from './en';
import { fr } from './fr';

export type Lang = 'en' | 'fr';
const dicts: Record<Lang, Record<Key, string>> = { en, fr };
let lang: Lang = (navigator.language || 'en').toLowerCase().startsWith('fr') ? 'fr' : 'en';
const subs = new Set<() => void>();

export const t = (k: Key): string => dicts[lang][k] ?? en[k] ?? k;
export const getLang = () => lang;
export function setLang(l: Lang) {
  lang = l;
  document.documentElement.lang = l;
  subs.forEach(f => f());
}
/** Re-run `fn` whenever the language changes (and once now). */
export function onLang(fn: () => void) { subs.add(fn); fn(); return () => subs.delete(fn); }
export type { Key };
