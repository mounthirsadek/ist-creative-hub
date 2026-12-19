'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { createPersistentStore, usePersistentStore } from '@/lib/store';
import { humanize } from '@/lib/format';
import { dirOf, hasKey, LOCALES, translate, translateLabel, type Locale, type Vars } from './core';

export const localeStore = createPersistentStore<Locale>('ich.locale', 'en', LOCALES);

interface I18nValue {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  t: (key: string, vars?: Vars, fallback?: string) => string;
  /** Translates an API enum value (e.g. status.COMPLETED); unknown values are humanised, never hidden. */
  te: (namespace: string, value: string | null | undefined) => string;
  /** Translates an English label supplied by the API (report columns); passes unknown labels through. */
  tl: (label: string) => string;
  setLocale: (locale: Locale) => void;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const locale = usePersistentStore(localeStore);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dirOf(locale);
  }, [locale]);

  const t = useCallback((key: string, vars?: Vars, fallback?: string) => translate(locale, key, vars, fallback), [locale]);
  const te = useCallback(
    (namespace: string, value: string | null | undefined) => {
      if (!value) return '—';
      const key = `${namespace}.${value}`;
      return hasKey(locale, key) || hasKey('en', key) ? translate(locale, key) : humanize(value);
    },
    [locale],
  );
  const tl = useCallback((label: string) => translateLabel(locale, label), [locale]);
  const value = useMemo<I18nValue>(() => ({ locale, dir: dirOf(locale), t, te, tl, setLocale: localeStore.set }), [locale, t, te, tl]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside <I18nProvider>');
  return ctx;
}
