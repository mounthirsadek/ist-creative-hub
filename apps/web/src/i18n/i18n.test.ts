import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { dictionaries, dirOf, flattenKeys, hasKey, interpolate, lookup, translate, translateLabel } from './core';

const SRC = path.resolve(__dirname, '..');

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

/** Every static key, template prefix (t(`a.b.${x}`)) and te() namespace referenced by the application code. */
function usedKeys() {
  const keys = new Set<string>();
  const groups = new Set<string>();
  for (const file of sourceFiles(SRC)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bt\(\s*['"]([A-Za-z0-9_.]+)['"]/g)) keys.add(m[1] as string);
    for (const m of src.matchAll(/'(validation\.[A-Za-z0-9_]+)'/g)) keys.add(m[1] as string);
    for (const m of src.matchAll(/\bt\(\s*`([A-Za-z0-9_.]+)\.\$\{/g)) groups.add(m[1] as string);
    for (const m of src.matchAll(/\bte\(\s*'([A-Za-z0-9_.]+)'/g)) groups.add(m[1] as string);
  }
  return { keys: [...keys].sort(), groups: [...groups].sort() };
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('i18n core', () => {
  it('resolves nested keys, interpolates variables and falls back safely', () => {
    expect(translate('en', 'common.cancel')).toBe('Cancel');
    expect(translate('ar', 'common.cancel')).toBe('إلغاء');
    expect(translate('en', 'common.pageOf', { page: 2, pages: 9 })).toBe('Page 2 of 9');
    expect(translate('ar', 'common.pageOf', { page: 2, pages: 9 })).toContain('2');
    expect(translate('en', 'missing.key')).toBe('missing.key');
    expect(translate('ar', 'missing.key', undefined, 'Fallback')).toBe('Fallback');
    expect(interpolate('{a} and {b}', { a: 1 })).toBe('1 and {b}');
    expect(lookup(dictionaries.en, 'common')).toBeUndefined();
    expect(hasKey('en', 'nav.dashboard')).toBe(true);
    expect(hasKey('en', 'nav.nope')).toBe(false);
  });

  it('maps locales to text direction', () => {
    expect(dirOf('en')).toBe('ltr');
    expect(dirOf('ar')).toBe('rtl');
  });

  it('translates API-provided labels and passes unknown ones through', () => {
    expect(translateLabel('en', 'Est. cost (USD)')).toBe('Est. cost (USD)');
    expect(translateLabel('ar', 'Employee')).toBe('الموظف');
    expect(translateLabel('ar', 'Some new column')).toBe('Some new column');
  });
});

describe('dictionaries', () => {
  const en = flattenKeys(dictionaries.en).sort();
  const ar = flattenKeys(dictionaries.ar).sort();

  it('English and Arabic define exactly the same keys', () => {
    expect(ar.filter((k) => !en.includes(k))).toEqual([]);
    expect(en.filter((k) => !ar.includes(k))).toEqual([]);
  });

  it('no value is empty and placeholders match between languages', () => {
    const get = (locale: 'en' | 'ar', key: string) => (key.startsWith('apiLabels.') ? (dictionaries[locale].apiLabels as Record<string, string>)[key.slice('apiLabels.'.length)] : lookup(dictionaries[locale], key)) as string;
    const mismatched: string[] = [];
    for (const key of en) {
      const a = get('en', key);
      const b = get('ar', key);
      expect(a.trim().length, key).toBeGreaterThan(0);
      expect(b.trim().length, key).toBeGreaterThan(0);
      if (placeholders(a).join() !== placeholders(b).join()) mismatched.push(key);
    }
    expect(mismatched).toEqual([]);
  });

  it('Arabic strings are actually translated (contain Arabic script)', () => {
    const untranslated = ar.filter((k) => !k.startsWith('apiLabels.')).filter((k) => !/[\u0600-\u06FF]/.test(lookup(dictionaries.ar, k) ?? ''));
    expect(untranslated).toEqual([]);
  });

  it('every key used in the source exists in both languages', () => {
    const { keys, groups } = usedKeys();
    expect(keys.length).toBeGreaterThan(500);
    expect(keys.filter((k) => !hasKey('en', k))).toEqual([]);
    expect(keys.filter((k) => !hasKey('ar', k))).toEqual([]);
    const isGroup = (locale: 'en' | 'ar', g: string) => flattenKeys(dictionaries[locale]).some((k) => k.startsWith(`${g}.`));
    expect(groups.filter((g) => !isGroup('en', g))).toEqual([]);
    expect(groups.filter((g) => !isGroup('ar', g))).toEqual([]);
  });
});
