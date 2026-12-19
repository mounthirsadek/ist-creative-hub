'use client';

import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { useApiMutation, useInvalidate, usePagedQuery } from '@/lib/query';
import { useTableState } from '@/lib/hooks';
import type { Department } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { DataTable, SearchInput, type Column } from '@/components/ui/data-table';
import { Dialog } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { RowMenu } from '@/components/ui/menu';
import { AutoForm } from '@/components/ui/auto-form';
import { useCompanies } from '@/components/layout/company-context';
import { useDirectory } from '@/components/shared';
import { opt, optNullable, req } from '@/lib/zod';

const schema = z.object({ companyId: req(), name: req(120).refine((v) => v.length >= 2, 'validation.tooShort'), code: opt(30), managerId: optNullable() });

export default function DepartmentsPage() {
  const { t } = useI18n();
  const table = useTableState();
  const { companies, companyId } = useCompanies();
  const query = usePagedQuery<Department>('/departments', { ...table.params, companyId: companyId ?? undefined });
  const invalidate = useInvalidate();
  const directory = useDirectory();
  const [editing, setEditing] = useState<Department | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Department | null>(null);
  const remove = useApiMutation((id: string) => api.delete(`/departments/${id}`), { invalidate: ['/departments'], successMessage: t('departments.deleted'), onSuccess: () => setDeleting(null) });
  const current = editing && editing !== 'new' ? editing : null;

  const columns: Column<Department>[] = [
    { key: 'name', header: t('common.name'), sortField: 'name', primary: true, cell: (d) => <span className="font-medium">{d.name}</span> },
    { key: 'code', header: t('departments.code'), cell: (d) => d.code ?? '—' },
    { key: 'company', header: t('common.company'), cell: (d) => d.company?.name ?? '—' },
    { key: 'manager', header: t('departments.manager'), cell: (d) => d.manager?.fullName ?? '—' },
    { key: 'users', header: t('nav.employees'), align: 'end', cell: (d) => d._count?.users ?? 0 },
  ];

  return (
    <>
      <PageHeader title={t('nav.departments')} description={t('departments.subtitle')} actions={<Button onClick={() => setEditing('new')} data-testid="create-button"><Plus aria-hidden className="size-4" />{t('departments.add')}</Button>} />
      <DataTable
        caption={t('nav.departments')} columns={columns} rows={query.data?.data} rowKey={(d) => d.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
        empty={{ title: t('departments.empty') }} page={table.page} totalPages={query.data?.meta.totalPages} total={query.data?.meta.total} pageSize={table.pageSize} onPageChange={table.setPage} sort={table.sort} onSortChange={table.setSort}
        toolbar={<SearchInput value={table.q} onChange={table.setQ} label={t('departments.search')} />}
        rowActions={(d) => <RowMenu label={t('common.actions')} actions={[
          { key: 'edit', label: t('common.edit'), icon: Pencil, onSelect: () => setEditing(d) },
          { key: 'delete', label: t('common.delete'), icon: Trash2, destructive: true, onSelect: () => setDeleting(d) },
        ]} />}
      />
      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={current ? t('departments.edit') : t('departments.add')}>
        {editing ? (
          <AutoForm
            key={current?.id ?? 'new'}
            schema={schema}
            defaultValues={{ companyId: current?.companyId ?? companyId ?? companies[0]?.id ?? '', name: current?.name ?? '', code: current?.code ?? '', managerId: current?.managerId ?? '' }}
            fields={[
              { name: 'companyId', label: t('common.company'), required: true, type: 'select', options: companies.map((c) => ({ value: c.id, label: c.name })), span: 2 },
              { name: 'name', label: t('common.name'), required: true },
              { name: 'code', label: t('departments.code') },
              { name: 'managerId', label: t('departments.manager'), type: 'select', options: directory.options, emptyOption: t('common.none'), span: 2 },
            ]}
            onCancel={() => setEditing(null)}
            onSubmit={async (v) => {
              if (current) await api.patch(`/departments/${current.id}`, v);
              else await api.post('/departments', v);
              invalidate('/departments');
              setEditing(null);
            }}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null); }} title={t('departments.deleteTitle', { name: deleting?.name ?? '' })} description={t('departments.deleteBody')} destructive confirmLabel={t('common.delete')} loading={remove.isPending} onConfirm={() => { if (deleting) remove.mutate(deleting.id); }} />
    </>
  );
}
