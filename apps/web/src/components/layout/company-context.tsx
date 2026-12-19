'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import { useApiQuery } from '@/lib/query';
import type { Paged } from '@/lib/api';
import type { Company, PublicSettings } from '@/lib/types';

interface CompanyContextValue {
  /** Companies the user may see (one for most employees, several for organisation-level roles). */
  companies: Company[];
  /** Selected company filter; undefined = all accessible companies. */
  companyId: string | undefined;
  setCompanyId: (id: string | undefined) => void;
  multi: boolean;
  companyName: (id: string | null | undefined) => string;
}

const Ctx = createContext<CompanyContextValue | null>(null);

export function CompanyProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const { data } = useApiQuery<Paged<Company>>(user ? '/companies' : null, { pageSize: 100 }, { staleTime: 5 * 60_000 });
  const value = useMemo<CompanyContextValue>(() => {
    const companies = data?.data ?? [];
    const multi = (user?.companyIds.length ?? 0) > 1;
    const companyId = multi && selected && user?.companyIds.includes(selected) ? selected : undefined;
    return { companies, companyId, setCompanyId: setSelected, multi, companyName: (id) => companies.find((c) => c.id === id)?.name ?? '—' };
  }, [data, selected, user]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCompanies(): CompanyContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useCompanies must be used inside <CompanyProvider>');
  return ctx;
}

/** Organisation currency table (base + rates) and branding, available to every signed-in user. */
export function usePublicSettings() {
  return useApiQuery<PublicSettings>('/settings/public', undefined, { staleTime: 10 * 60_000 });
}
