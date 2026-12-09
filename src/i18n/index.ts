import { en, type Key } from './en';
import { fr } from './fr';
import { ja } from './ja';

export type Lang = 'en' | 'fr' | 'ja';
export const LANGS: Lang[] = ['fr', 'en', 'ja'];
/** each language's name, in itself */
export const LANG_NAME: Record<Lang, string> = { fr: 'Français', en: 'English', ja: '日本語' };
const dicts: Record<Lang, Record<Key, string>> = { en, fr, ja };
const sys = (navigator.language || 'en').toLowerCase();
let lang: Lang = sys.startsWith('fr') ? 'fr' : sys.startsWith('ja') ? 'ja' : 'en';
document.documentElement.lang = lang;
const subs = new Set<() => void>();

export const t = (k: Key): string => dicts[lang][k] ?? en[k] ?? k;
export const getLang = () => lang;
/** `t` with {placeholders} filled in */
export const tf = (k: Key, vars: Record<string, string | number>): string => t(k).replace(/\{(\w+)\}/g, (_, v) => String(vars[v] ?? ''));
export function setLang(l: Lang) {
  lang = l;
  document.documentElement.lang = l;
  subs.forEach(f => f());
}
/** Re-run `fn` whenever the language changes (and once now). */
export function onLang(fn: () => void) { subs.add(fn); fn(); return () => subs.delete(fn); }
export type { Key };
