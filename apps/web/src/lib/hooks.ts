'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { SortState } from '@/components/ui/data-table';

export function useDebounced<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

/** Search + sort + pagination state for server-driven tables. Changing the query or a filter returns to page 1. */
export function useTableState(initial: { pageSize?: number } = {}) {
  const [page, setPage] = useState(1);
  const [q, setQRaw] = useState('');
  const [sort, setSortRaw] = useState<SortState>({});
  const debouncedQ = useDebounced(q, 300);
  const pageSize = initial.pageSize ?? 20;
  const setQ = useCallback((v: string) => { setQRaw(v); setPage(1); }, []);
  const setSort = useCallback((s: SortState) => { setSortRaw(s); setPage(1); }, []);
  const resetPage = useCallback(() => setPage(1), []);
  const params = useMemo(() => ({ page, pageSize, q: debouncedQ || undefined, sort: sort.sort, order: sort.order }), [page, pageSize, debouncedQ, sort]);
  return { page, setPage, q, setQ, sort, setSort, pageSize, params, resetPage };
}

export function useDisclosure<T = true>() {
  const [value, setValue] = useState<T | null>(null);
  return { value, isOpen: value !== null, open: (v: T) => setValue(v), close: () => setValue(null), onOpenChange: (o: boolean) => { if (!o) setValue(null); } };
}

/** A single URL search parameter as state (deep links such as /approvals?id=…). */
export function useUrlParam(name: string): [string | null, (value: string | null) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const value = params.get(name);
  const set = useCallback(
    (next: string | null) => {
      const sp = new URLSearchParams(params.toString());
      if (next === null || next === '') sp.delete(name);
      else sp.set(name, next);
      const qs = sp.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, params, name],
  );
  return [value, set];
}
