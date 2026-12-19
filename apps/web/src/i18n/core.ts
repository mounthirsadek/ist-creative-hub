import en from './locales/en.json';
import ar from './locales/ar.json';

export type Locale = 'en' | 'ar';
export const LOCALES: readonly Locale[] = ['en', 'ar'];
export const DEFAULT_LOCALE: Locale = 'en';

type Dict = { [key: string]: string | Dict };
export const dictionaries: Record<Locale, Dict> = { en: en as Dict, ar: ar as Dict };

export function dirOf(locale: Locale): 'ltr' | 'rtl' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

export function lookup(dict: Dict, key: string): string | undefined {
  let node: string | Dict | undefined = dict;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

export type Vars = Record<string, string | number | null | undefined>;

export function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (vars[name] === undefined || vars[name] === null ? match : String(vars[name])));
}

/** Translates `key`; falls back to English, then to `fallback`, then to the key itself. */
export function translate(locale: Locale, key: string, vars?: Vars, fallback?: string): string {
  const found = lookup(dictionaries[locale], key) ?? lookup(dictionaries.en, key);
  return interpolate(found ?? fallback ?? key, vars);
}

export function hasKey(locale: Locale, key: string): boolean {
  return lookup(dictionaries[locale], key) !== undefined;
}

export function flattenKeys(dict: Dict, prefix = ''): string[] {
  return Object.entries(dict).flatMap(([k, v]) => (typeof v === 'string' ? [`${prefix}${k}`] : flattenKeys(v, `${prefix}${k}.`)));
}

/** Translates a human label that the API returns in English (report column titles). Unknown labels pass through unchanged. */
export function translateLabel(locale: Locale, label: string): string {
  const map = dictionaries[locale].apiLabels;
  if (typeof map === 'object' && map !== null) {
    const hit = map[label];
    if (typeof hit === 'string') return hit;
  }
  return label;
}
