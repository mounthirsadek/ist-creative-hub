'use client';

import { useSyncExternalStore } from 'react';

/** Tiny external store persisted to localStorage (UI preferences only — never credentials). */
export function createPersistentStore<T extends string>(storageKey: string, fallback: T, allowed: readonly T[]) {
  const listeners = new Set<() => void>();
  let value: T | undefined;

  function read(): T {
    if (value !== undefined) return value;
    try {
      const raw = window.localStorage.getItem(storageKey);
      value = raw && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
    } catch {
      value = fallback;
    }
    return value;
  }

  return {
    get: read,
    set(next: T) {
      if (!(allowed as readonly string[]).includes(next)) return;
      value = next;
      try {
        window.localStorage.setItem(storageKey, next);
      } catch {
        /* storage unavailable (private mode) — keep in memory */
      }
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    fallback,
  };
}

export function usePersistentStore<T extends string>(store: ReturnType<typeof createPersistentStore<T>>): T {
  return useSyncExternalStore(store.subscribe, store.get, () => store.fallback);
}

