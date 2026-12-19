'use client';

import type { ReactNode } from 'react';
import { ExternalLink as ExternalIcon } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useApiQuery } from '@/lib/query';
import type { Paged } from '@/lib/api';
import type { Department, DirectoryUser, Project, ProviderCatalogueItem } from '@/lib/types';
import { MockBadge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import { useAuth } from '@/lib/auth';

export function useProviders() {
  return useApiQuery<ProviderCatalogueItem[]>('/providers', undefined, { staleTime: 30_000 });
}

/** Projects the signed-in user may charge work to (active / planning projects they are a member of). */
export function useMyProjects() {
  const { can } = useAuth();
  const q = useApiQuery<Paged<Project>>(can('projects.view') ? '/projects' : null, { mine: 'true', pageSize: 100, sort: 'name', order: 'asc' }, { staleTime: 60_000 });
  const open = (q.data?.data ?? []).filter((p) => p.status === 'ACTIVE' || p.status === 'PLANNING');
  return { ...q, options: open.map((p) => ({ value: p.id, label: `${p.name} · ${p.code}` })) };
}

export function useAllProjects(companyId?: string) {
  const { can } = useAuth();
  const q = useApiQuery<Paged<Project>>(can('projects.view') ? '/projects' : null, { pageSize: 100, sort: 'name', order: 'asc', companyId }, { staleTime: 60_000 });
  return { ...q, options: (q.data?.data ?? []).map((p) => ({ value: p.id, label: `${p.name} · ${p.code}` })) };
}

export function ProviderName({ providerKey, name, isMock, className }: { providerKey?: string | null; name?: string; isMock?: boolean; className?: string }) {
  const { t } = useI18n();
  const { data } = useProviders();
  const provider = data?.find((p) => p.key === providerKey);
  const mock = isMock ?? provider?.isMock ?? false;
  return (
    <span className={cn('inline-flex max-w-full flex-wrap items-center gap-1.5', className)}>
      <span className="truncate">{name ?? provider?.name ?? providerKey ?? '—'}</span>
      {mock ? <MockBadge label={t('common.mock')} /> : null}
    </span>
  );
}

/** External link: always opens in a new tab with rel="noopener noreferrer". Only http(s) URLs are rendered as links. */
export function ExternalLink({ href, children, className }: { href: string | null | undefined; children: ReactNode; className?: string }) {
  const { t } = useI18n();
  if (!href || !/^https?:\/\//i.test(href)) return <span className={className}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn('inline-flex items-center gap-1 font-medium text-accent-strong underline-offset-4 hover:underline', className)}>
      {children}
      <ExternalIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="sr-only">{t('common.opensNewTab')}</span>
    </a>
  );
}

export function isSafeHttpUrl(url: string | null | undefined): url is string {
  return !!url && /^https?:\/\//i.test(url);
}

/** Image sources accepted from the API: https / http (signed storage URLs), data:image and blob URLs only. */
export function safeImageSrc(url: string | null | undefined): string | null {
  if (!url) return null;
  return /^(https?:\/\/|data:image\/|blob:)/i.test(url) ? url : null;
}

export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function openInNewTab(url: string) {
  if (!isSafeHttpUrl(url)) return;
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function DefList({ items, className }: { items: { label: string; value: ReactNode; hidden?: boolean }[]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2', className)}>
      {items.filter((i) => !i.hidden).map((i) => (
        <div key={i.label} className="min-w-0">
          <dt className="text-xs text-muted">{i.label}</dt>
          <dd className="mt-0.5 break-words text-fg">{i.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Thumb({ src, alt, className }: { src: string | null | undefined; alt: string; className?: string }) {
  const safe = safeImageSrc(src);
  return (
    <div className={cn('relative overflow-hidden bg-surface-2', className)}>
      {safe ? (
        // Provider previews and signed storage URLs are remote, short-lived and already sized; next/image optimisation does not apply.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={safe} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="size-full object-cover" />
      ) : (
        <div aria-hidden className="grid size-full place-items-center text-xs text-muted">—</div>
      )}
    </div>
  );
}

export function useDepartments(companyId?: string | null) {
  const q = useApiQuery<Paged<Department>>('/departments', { pageSize: 100, sort: 'name', order: 'asc', companyId: companyId || undefined }, { staleTime: 60_000 });
  return { ...q, options: (q.data?.data ?? []).map((d) => ({ value: d.id, label: d.company && !companyId ? `${d.name} · ${d.company.name}` : d.name })) };
}

/** Lightweight people picker source (id, name, job title) limited to what the caller may see. */
export function useDirectory(companyId?: string | null) {
  const q = useApiQuery<DirectoryUser[]>('/users/directory', { companyId: companyId || undefined }, { staleTime: 60_000 });
  return { ...q, options: (q.data ?? []).map((u) => ({ value: u.id, label: u.jobTitle ? `${u.fullName} — ${u.jobTitle}` : u.fullName })) };
}
