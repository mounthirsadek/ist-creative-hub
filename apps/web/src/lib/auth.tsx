'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, type Tokens } from './api';
import { canAll, canAny } from './nav';
import type { Me } from './types';
import { localeStore } from '@/i18n';
import { themeStore, type ThemePref } from './theme';
import type { Locale } from '@/i18n/core';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';
export type LoginResult = { kind: 'ok'; user: Me } | { kind: '2fa'; challengeToken: string };

interface AuthValue {
  status: AuthStatus;
  user: Me | null;
  permissions: ReadonlySet<string>;
  can: (...anyOf: string[]) => boolean;
  canAll: (...allOf: string[]) => boolean;
  login: (email: string, password: string) => Promise<LoginResult>;
  verifyTwoFactor: (challengeToken: string, code: string) => Promise<Me>;
  /** Stores rotated tokens (password change) and reloads the profile. */
  adoptTokens: (tokens: Tokens) => Promise<Me>;
  reloadUser: () => Promise<Me | null>;
  setUser: (user: Me) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);
const EMPTY: ReadonlySet<string> = new Set();

function applyProfilePreferences(user: Me) {
  if (user.locale === 'en' || user.locale === 'ar') localeStore.set(user.locale as Locale);
  if (user.theme === 'light' || user.theme === 'dark' || user.theme === 'system') themeStore.set(user.theme as ThemePref);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUserState] = useState<Me | null>(null);
  const queryClient = useQueryClient();
  const booted = useRef(false);

  const loadMe = useCallback(async () => {
    const me = await api.get<Me>('/auth/me');
    applyProfilePreferences(me);
    setUserState(me);
    setStatus('authenticated');
    return me;
  }, []);

  const drop = useCallback(() => {
    api.setAccessToken(null);
    setUserState(null);
    setStatus('anonymous');
    queryClient.clear();
  }, [queryClient]);

  // Bootstrap: the access token is memory-only, so every page load starts by rotating the refresh cookie.
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    api.setOnSessionExpired(drop);
    (async () => {
      try {
        if (await api.refresh()) await loadMe();
        else setStatus('anonymous');
      } catch {
        setStatus('anonymous');
      }
    })();
  }, [drop, loadMe]);

  const login = useCallback(
    async (email: string, password: string): Promise<LoginResult> => {
      const res = await api.post<Tokens | { twoFactorRequired: true; challengeToken: string }>('/auth/login', { email, password }, { anonymous: true });
      if ('twoFactorRequired' in res) return { kind: '2fa', challengeToken: res.challengeToken };
      api.setAccessToken(res.accessToken);
      return { kind: 'ok', user: await loadMe() };
    },
    [loadMe],
  );

  const verifyTwoFactor = useCallback(
    async (challengeToken: string, code: string) => {
      const res = await api.post<Tokens>('/auth/2fa/verify', { challengeToken, code }, { anonymous: true });
      api.setAccessToken(res.accessToken);
      return loadMe();
    },
    [loadMe],
  );

  const adoptTokens = useCallback(
    async (tokens: Tokens) => {
      api.setAccessToken(tokens.accessToken);
      return loadMe();
    },
    [loadMe],
  );

  const reloadUser = useCallback(async () => {
    try {
      return await loadMe();
    } catch {
      return null;
    }
  }, [loadMe]);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout', {}, { anonymous: true });
    } catch {
      /* the local session is dropped regardless */
    }
    drop();
  }, [drop]);

  const permissions = useMemo<ReadonlySet<string>>(() => (user ? new Set(user.permissions) : EMPTY), [user]);
  const value = useMemo<AuthValue>(
    () => ({
      status, user, permissions,
      can: (...anyOf) => canAny(permissions, anyOf),
      canAll: (...allOf) => canAll(permissions, allOf),
      login, verifyTwoFactor, adoptTokens, reloadUser, setUser: setUserState, logout,
    }),
    [status, user, permissions, login, verifyTwoFactor, adoptTokens, reloadUser, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
