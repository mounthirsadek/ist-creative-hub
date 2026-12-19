'use client';

import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { useApiMutation, useInvalidate, usePagedQuery } from '@/lib/query';
import { useTableState } from '@/lib/hooks';
import type { Company } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable, SearchInput, type Column } from '@/components/ui/data-table';
import { Dialog } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { RowMenu } from '@/components/ui/menu';
import { AutoForm } from '@/components/ui/auto-form';
import { currencyCode, opt, req } from '@/lib/zod';
import { formatDate } from '@/lib/format';

const schema = z.object({
  name: req(120).refine((v) => v.length >= 2, 'validation.tooShort'),
  slug: z.string().trim().regex(/^([a-z0-9-]{2,60})?$/, 'validation.slug').transform((v) => v || undefined),
  legalName: opt(200),
  brandColor: z.string().trim().regex(/^(#[0-9a-fA-F]{6})?$/, 'validation.hexColor').transform((v) => v || undefined),
  logoUrl: z.string().trim().max(500, 'validation.tooLong').regex(/^(https:\/\/\S+)?$/, 'validation.httpsUrl').transform((v) => v || undefined),
  defaultCurrency: currencyCode,
  isActive: z.boolean(),
});

export default function CompaniesPage() {
  const { t, te, locale } = useI18n();
  const table = useTableState();
  const query = usePagedQuery<Company>('/companies', table.params);
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState<Company | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Company | null>(null);
  const remove = useApiMutation((id: string) => api.delete(`/companies/${id}`), { invalidate: ['/companies'], successMessage: t('companies.deleted'), onSuccess: () => setDeleting(null) });

  const columns: Column<Company>[] = [
    { key: 'name', header: t('common.name'), sortField: 'name', primary: true, cell: (c) => (
      <span className="flex items-center gap-2.5"><span aria-hidden className="size-3 shrink-0 rounded-full border border-line" style={{ backgroundColor: c.brandColor ?? 'transparent' }} /><span className="font-medium">{c.name}</span></span>
    ) },
    { key: 'legal', header: t('companies.legalName'), cell: (c) => c.legalName ?? '—', hideOnMobile: true },
    { key: 'currency', header: t('common.currency'), cell: (c) => c.defaultCurrency },
    { key: 'departments', header: t('nav.departments'), align: 'end', cell: (c) => c._count?.departments ?? 0 },
    { key: 'users', header: t('nav.employees'), align: 'end', cell: (c) => c._count?.users ?? 0 },
    { key: 'projects', header: t('nav.projects'), align: 'end', cell: (c) => c._count?.projects ?? 0, hideOnMobile: true },
    { key: 'status', header: t('common.status'), cell: (c) => <StatusBadge status={c.isActive ? 'ACTIVE' : 'DISABLED'} label={te('status', c.isActive ? 'ACTIVE' : 'INACTIVE')} /> },
    { key: 'createdAt', header: t('common.created'), sortField: 'createdAt', cell: (c) => formatDate(c.createdAt, locale), hideOnMobile: true },
  ];
  const current = editing && editing !== 'new' ? editing : null;

  return (
    <>
      <PageHeader title={t('nav.companies')} description={t('companies.subtitle')} actions={<Button onClick={() => setEditing('new')} data-testid="create-button"><Plus aria-hidden className="size-4" />{t('companies.add')}</Button>} />
      <DataTable
        caption={t('nav.companies')} columns={columns} rows={query.data?.data} rowKey={(c) => c.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
        empty={{ title: t('companies.empty') }} page={table.page} totalPages={query.data?.meta.totalPages} total={query.data?.meta.total} pageSize={table.pageSize} onPageChange={table.setPage} sort={table.sort} onSortChange={table.setSort}
        toolbar={<SearchInput value={table.q} onChange={table.setQ} label={t('companies.search')} />}
        rowActions={(c) => <RowMenu label={t('common.actions')} actions={[
          { key: 'edit', label: t('common.edit'), icon: Pencil, onSelect: () => setEditing(c) },
          { key: 'delete', label: t('common.delete'), icon: Trash2, destructive: true, onSelect: () => setDeleting(c) },
        ]} />}
      />
      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={current ? t('companies.edit') : t('companies.add')} size="lg">
        {editing ? (
          <AutoForm
            key={current?.id ?? 'new'}
            schema={schema}
            defaultValues={{ name: current?.name ?? '', slug: current?.slug ?? '', legalName: current?.legalName ?? '', brandColor: current?.brandColor ?? '', logoUrl: current?.logoUrl ?? '', defaultCurrency: current?.defaultCurrency ?? 'AED', isActive: current?.isActive ?? true }}
            fields={[
              { name: 'name', label: t('common.name'), required: true },
              { name: 'legalName', label: t('companies.legalName') },
              { name: 'slug', label: t('companies.slug'), hint: t('companies.slugHint') },
              { name: 'defaultCurrency', label: t('companies.defaultCurrency'), required: true, type: 'select', options: ['AED', 'USD', 'EUR', 'GBP', 'SAR', 'EGP'].map((c) => ({ value: c, label: c })) },
              { name: 'brandColor', label: t('companies.brandColor'), type: 'color', placeholder: '#12394A' },
              { name: 'logoUrl', label: t('companies.logoUrl'), type: 'url', placeholder: 'https://' },
              { name: 'isActive', label: t('companies.active'), type: 'switch', span: 2 },
            ]}
            onCancel={() => setEditing(null)}
            onSubmit={async (v) => {
              if (current) await api.patch(`/companies/${current.id}`, v);
              else await api.post('/companies', v);
              invalidate('/companies');
              setEditing(null);
            }}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null); }} title={t('companies.deleteTitle', { name: deleting?.name ?? '' })} description={t('companies.deleteBody')} destructive confirmLabel={t('common.delete')} loading={remove.isPending} onConfirm={() => { if (deleting) remove.mutate(deleting.id); }} />
    </>
  );
}
