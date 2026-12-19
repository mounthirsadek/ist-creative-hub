'use client';

import { useCallback } from 'react';
import { api } from './api';
import { useAuth } from './auth';
import { themeStore, type ThemePref } from './theme';
import { localeStore } from '@/i18n';
import type { Locale } from '@/i18n/core';
import type { Me } from './types';

/** Applies a preference immediately (localStorage, also used before login) and persists it to the profile when signed in. */
export function usePreferences() {
  const { status, setUser } = useAuth();
  const persist = useCallback(
    async (patch: { locale?: Locale; theme?: ThemePref }) => {
      if (status !== 'authenticated') return;
      try {
        setUser(await api.patch<Me>('/users/me/profile', patch));
      } catch {
        /* the local preference still applies; the profile is retried on the next change */
      }
    },
    [status, setUser],
  );
  const setLocale = useCallback((locale: Locale) => { localeStore.set(locale); void persist({ locale }); }, [persist]);
  const setTheme = useCallback((theme: ThemePref) => { themeStore.set(theme); void persist({ theme }); }, [persist]);
  return { setLocale, setTheme };
}
