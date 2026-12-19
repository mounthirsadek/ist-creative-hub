'use client';

import { useState } from 'react';
import { Archive, Eye, Pencil, Plus, Users } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useApiQuery, useInvalidate, usePagedQuery } from '@/lib/query';
import { useTableState, useUrlParam } from '@/lib/hooks';
import type { Project, ProjectDetail } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable, SearchInput, type Column } from '@/components/ui/data-table';
import { Dialog, Drawer } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { RowMenu } from '@/components/ui/menu';
import { AutoForm } from '@/components/ui/auto-form';
import { Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/toggle';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { useCompanies } from '@/components/layout/company-context';
import { DefList, useDepartments, useDirectory } from '@/components/shared';
import { dateOpt, opt, optNullable, req } from '@/lib/zod';
import { formatDate, formatNumber, toDateInput } from '@/lib/format';

const STATUSES = ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED'];
const schema = z.object({
  companyId: req(), departmentId: optNullable(), code: z.string().trim().regex(/^[A-Za-z0-9-_]{2,30}$/, 'validation.projectCode'), name: req(160).refine((v) => v.length >= 2, 'validation.tooShort'),
  description: opt(2000), clientName: opt(160), status: req(), startDate: dateOpt, endDate: dateOpt,
});
const membersSchema = z.object({ userIds: z.array(z.string()).max(200) });

export default function ProjectsPage() {
  const { t, te, locale } = useI18n();
  const { can } = useAuth();
  const manage = can('projects.manage');
  const table = useTableState();
  const { companies, companyId } = useCompanies();
  const [status, setStatus] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const query = usePagedQuery<Project>('/projects', { ...table.params, companyId: companyId ?? undefined, status: status || undefined, mine: mineOnly ? 'true' : undefined });
  const invalidate = useInvalidate();
  const [openId, setOpenId] = useUrlParam('id');
  const [editing, setEditing] = useState<Project | 'new' | null>(null);
  const [archiving, setArchiving] = useState<Project | null>(null);
  const [formCompany, setFormCompany] = useState<string | undefined>(undefined);
  const departments = useDepartments(formCompany);
  const archive = useApiMutation((id: string) => api.delete(`/projects/${id}`), { invalidate: ['/projects'], successMessage: t('projects.archived'), onSuccess: () => setArchiving(null) });
  const current = editing && editing !== 'new' ? editing : null;
  const openEdit = (p: Project | 'new') => { setFormCompany(p === 'new' ? (companyId ?? companies[0]?.id) : p.companyId); setEditing(p); };

  const columns: Column<Project>[] = [
    { key: 'name', header: t('common.name'), sortField: 'name', primary: true, cell: (p) => <span className="font-medium">{p.name}</span> },
    { key: 'code', header: t('projects.code'), sortField: 'code', cell: (p) => <span className="tabular">{p.code}</span> },
    { key: 'company', header: t('common.company'), cell: (p) => p.company?.name ?? '—', hideOnMobile: true },
    { key: 'department', header: t('common.department'), cell: (p) => p.department?.name ?? '—', hideOnMobile: true },
    { key: 'members', header: t('projects.members'), align: 'end', cell: (p) => p._count?.members ?? 0 },
    { key: 'status', header: t('common.status'), sortField: 'status', cell: (p) => <StatusBadge status={p.status} label={te('projectStatus', p.status)} /> },
    { key: 'endDate', header: t('projects.endDate'), cell: (p) => formatDate(p.endDate, locale) },
  ];

  return (
    <>
      <PageHeader title={t('nav.projects')} description={t('projects.subtitle')} actions={manage ? <Button onClick={() => openEdit('new')} data-testid="create-button"><Plus aria-hidden className="size-4" />{t('projects.add')}</Button> : undefined} />
      <DataTable
        caption={t('nav.projects')} columns={columns} rows={query.data?.data} rowKey={(p) => p.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
        empty={{ title: t('projects.empty'), description: t('projects.emptyHint') }} page={table.page} totalPages={query.data?.meta.totalPages} total={query.data?.meta.total} pageSize={table.pageSize} onPageChange={table.setPage} sort={table.sort} onSortChange={table.setSort}
        onRowClick={(p) => setOpenId(p.id)}
        toolbar={
          <>
            <SearchInput value={table.q} onChange={table.setQ} label={t('projects.search')} />
            <Select aria-label={t('common.status')} className="sm:w-48" value={status} onChange={(e) => { setStatus(e.target.value); table.resetPage(); }} placeholder={t('common.allStatuses')} options={STATUSES.map((s) => ({ value: s, label: te('projectStatus', s) }))} />
            <span className="flex items-center gap-2 text-sm text-fg"><Switch id="mine-only" checked={mineOnly} onCheckedChange={(v) => { setMineOnly(v); table.resetPage(); }} /><label htmlFor="mine-only">{t('projects.mineOnly')}</label></span>
          </>
        }
        rowActions={(p) => <RowMenu label={t('common.actions')} actions={[
          { key: 'view', label: t('common.viewDetails'), icon: Eye, onSelect: () => setOpenId(p.id) },
          { key: 'edit', label: t('common.edit'), icon: Pencil, hidden: !manage, onSelect: () => openEdit(p) },
          { key: 'archive', label: t('projects.archive'), icon: Archive, destructive: true, hidden: !manage || p.status === 'ARCHIVED', onSelect: () => setArchiving(p) },
        ]} />}
      />
      <ProjectDrawer id={openId} onClose={() => setOpenId(null)} manage={manage} />
      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={current ? t('projects.edit') : t('projects.add')} size="lg">
        {editing ? (
          <AutoForm
            key={`${current?.id ?? 'new'}:${formCompany}`}
            schema={schema}
            defaultValues={{ companyId: formCompany ?? '', departmentId: current && current.companyId === formCompany ? current.departmentId ?? '' : '', code: current?.code ?? '', name: current?.name ?? '', description: current?.description ?? '', clientName: current?.clientName ?? '', status: current?.status ?? 'PLANNING', startDate: toDateInput(current?.startDate), endDate: toDateInput(current?.endDate) }}
            fields={[
              { name: 'name', label: t('common.name'), required: true },
              { name: 'code', label: t('projects.code'), required: true, hint: t('projects.codeHint') },
              { name: 'companyId', label: t('common.company'), required: true, type: 'select', options: companies.map((c) => ({ value: c.id, label: c.name })), disabled: companies.length <= 1 || !!current },
              { name: 'departmentId', label: t('common.department'), type: 'select', options: departments.options, emptyOption: t('common.none') },
              { name: 'clientName', label: t('projects.client') },
              { name: 'status', label: t('common.status'), type: 'select', options: STATUSES.map((s) => ({ value: s, label: te('projectStatus', s) })) },
              { name: 'startDate', label: t('projects.startDate'), type: 'date' },
              { name: 'endDate', label: t('projects.endDate'), type: 'date' },
              { name: 'description', label: t('common.description'), type: 'textarea', span: 2 },
            ]}
            onCancel={() => setEditing(null)}
            onSubmit={async (v) => {
              const body = { ...v, companyId: v.companyId || formCompany };
              if (current) await api.patch(`/projects/${current.id}`, body);
              else await api.post('/projects', body);
              invalidate('/projects');
              setEditing(null);
            }}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog open={archiving !== null} onOpenChange={(o) => { if (!o) setArchiving(null); }} title={t('projects.archiveTitle', { name: archiving?.name ?? '' })} description={t('projects.archiveBody')} destructive confirmLabel={t('projects.archive')} loading={archive.isPending} onConfirm={() => { if (archiving) archive.mutate(archiving.id); }} />
    </>
  );
}

function ProjectDrawer({ id, onClose, manage }: { id: string | null; onClose: () => void; manage: boolean }) {
  const { t, te, locale } = useI18n();
  const q = useApiQuery<ProjectDetail>(id ? `/projects/${id}` : null);
  const p = q.data;
  const directory = useDirectory(p?.companyId);
  const invalidate = useInvalidate();
  const [editMembers, setEditMembers] = useState(false);
  return (
    <Drawer open={id !== null} onOpenChange={(o) => { if (!o) { setEditMembers(false); onClose(); } }} title={p?.name ?? t('projects.details')} description={p ? `${p.code} · ${p.company?.name ?? ''}` : undefined} testId="project-drawer">
      {q.error ? <ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /> : !p ? <SkeletonRows /> : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2"><StatusBadge status={p.status} label={te('projectStatus', p.status)} /></div>
          {p.description ? <p className="text-sm leading-6 text-fg/90">{p.description}</p> : null}
          <DefList items={[
            { label: t('common.department'), value: p.department?.name ?? '—' },
            { label: t('projects.client'), value: p.clientName ?? '—' },
            { label: t('projects.startDate'), value: formatDate(p.startDate, locale) },
            { label: t('projects.endDate'), value: formatDate(p.endDate, locale) },
          ]} />
          <section>
            <h3 className="mb-2 text-sm font-semibold text-fg">{t('projects.activity')}</h3>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {([['downloads', p.stats.downloads], ['generations', p.stats.generations], ['assets', p.stats.assets], ['licenses', p.stats.licenses], ['creditsUsed', p.stats.creditsUsed]] as const).map(([k, v]) => (
                <div key={k} className="rounded-xl bg-surface-2 px-3 py-2.5"><dt className="text-xs text-muted">{t(`projects.stats.${k}`)}</dt><dd className="tabular mt-0.5 text-lg font-semibold text-fg">{formatNumber(v, locale)}</dd></div>
              ))}
            </dl>
          </section>
          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-fg">{t('projects.members')} ({p.members.length})</h3>
              {manage && !editMembers ? <Button size="sm" variant="outline" onClick={() => setEditMembers(true)}><Users aria-hidden className="size-4" />{t('projects.manageMembers')}</Button> : null}
            </div>
            {editMembers ? (
              <AutoForm
                schema={membersSchema}
                columns={1}
                defaultValues={{ userIds: p.members.map((m) => m.userId) }}
                fields={[{ name: 'userIds', label: t('projects.members'), type: 'checkbox-group', options: directory.options }]}
                onCancel={() => setEditMembers(false)}
                onSubmit={async (v) => { await api.put(`/projects/${p.id}/members`, v); invalidate('/projects'); setEditMembers(false); }}
              />
            ) : p.members.length === 0 ? <EmptyState icon={Users} title={t('projects.noMembers')} className="py-6" /> : (
              <ul className="divide-y divide-line rounded-xl border border-line">
                {p.members.map((m) => (
                  <li key={m.userId} className="px-3 py-2.5"><p className="text-sm font-medium text-fg">{m.user.fullName}</p><p className="text-xs text-muted">{m.user.jobTitle ?? m.user.email}</p></li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Drawer>
  );
}
