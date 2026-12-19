'use client';

import { useEffect } from 'react';
import { createPersistentStore, usePersistentStore } from './store';

export type ThemePref = 'light' | 'dark' | 'system';
export const THEMES: readonly ThemePref[] = ['light', 'dark', 'system'];
export const themeStore = createPersistentStore<ThemePref>('ich.theme', 'system', THEMES);

export function resolveTheme(pref: ThemePref, systemDark: boolean): 'light' | 'dark' {
  return pref === 'system' ? (systemDark ? 'dark' : 'light') : pref;
}

function apply(pref: ThemePref) {
  const dark = resolveTheme(pref, window.matchMedia('(prefers-color-scheme: dark)').matches) === 'dark';
  document.documentElement.classList.toggle('dark', dark);
}

/** Keeps <html class="dark"> in sync with the stored preference and the OS setting. */
export function ThemeSync() {
  const pref = usePersistentStore(themeStore);
  useEffect(() => {
    apply(pref);
    if (pref !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => apply('system');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [pref]);
  return null;
}

export function useThemePref(): ThemePref {
  return usePersistentStore(themeStore);
}

/**
 * Runs before hydration (inline, nonce'd) so the correct theme / language direction is painted on first frame.
 * Static string — contains no user or API data.
 */
export const PRE_HYDRATION_SCRIPT = `(function(){try{var d=document.documentElement;var t=localStorage.getItem('ich.theme')||'system';var dark=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(dark)d.classList.add('dark');var l=localStorage.getItem('ich.locale');if(l==='ar'){d.lang='ar';d.dir='rtl';}}catch(e){}})();`;
