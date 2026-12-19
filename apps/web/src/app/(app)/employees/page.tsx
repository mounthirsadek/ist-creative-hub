'use client';

import { useState } from 'react';
import { Eye, KeyRound, Pencil, Plus, ShieldOff, UserCheck, UserX } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useApiQuery, useInvalidate, usePagedQuery } from '@/lib/query';
import { useTableState, useUrlParam } from '@/lib/hooks';
import type { Role, User, UserDetail } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable, SearchInput, type Column } from '@/components/ui/data-table';
import { Dialog, Drawer } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { RowMenu } from '@/components/ui/menu';
import { AutoForm } from '@/components/ui/auto-form';
import { Select } from '@/components/ui/input';
import { Alert, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { useCompanies } from '@/components/layout/company-context';
import { DefList, useDepartments, useDirectory } from '@/components/shared';
import { email, opt, optNullable, optNum, req } from '@/lib/zod';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format';

const schema = z.object({
  employeeId: req(40), fullName: req(160).refine((v) => v.length >= 2, 'validation.tooShort'), email, companyId: req(), departmentId: optNullable(), jobTitle: opt(120), managerId: optNullable(),
  roleKeys: z.array(z.string()).min(1, 'validation.required').max(10), dailyDownloadLimit: optNum({ min: 0, int: true }), monthlyDownloadLimit: optNum({ min: 0, int: true }),
});

export default function EmployeesPage() {
  const { t, te, locale } = useI18n();
  const { can } = useAuth();
  const manage = can('employees.manage');
  const table = useTableState();
  const { companies, companyId } = useCompanies();
  const [status, setStatus] = useState('');
  const [role, setRole] = useState('');
  const roles = useApiQuery<Role[]>('/roles');
  const query = usePagedQuery<User>('/users', { ...table.params, companyId: companyId ?? undefined, status: status || undefined, role: role || undefined });
  const invalidate = useInvalidate();
  const [openId, setOpenId] = useUrlParam('id');
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [formCompany, setFormCompany] = useState<string | undefined>();
  const departments = useDepartments(formCompany);
  const directory = useDirectory(formCompany);
  const [statusChange, setStatusChange] = useState<{ user: User; status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED' } | null>(null);
  const [resetting, setResetting] = useState<{ user: User; kind: 'password' | '2fa' } | null>(null);
  const [secret, setSecret] = useState<{ name: string; password: string } | null>(null);
  const current = editing && editing !== 'new' ? editing : null;
  const roleName = (r: { key: string; name: string }) => t(`roles.names.${r.key}`, undefined, r.name);
  const openEdit = (u: User | 'new') => { setFormCompany(u === 'new' ? (companyId ?? companies[0]?.id) : u.companyId); setEditing(u); };

  const changeStatus = useApiMutation((v: { id: string; status: string }) => api.post(`/users/${v.id}/status`, { status: v.status }), { invalidate: ['/users'], successMessage: t('employees.statusUpdated'), onSuccess: () => setStatusChange(null) });
  const reset = useApiMutation(
    async (v: { user: User; kind: 'password' | '2fa' }) => (v.kind === 'password' ? api.post<{ temporaryPassword: string }>(`/users/${v.user.id}/reset-password`) : api.post<null>(`/users/${v.user.id}/reset-2fa`)),
    { invalidate: ['/users'], onSuccess: (data, v) => { setResetting(null); if (v.kind === 'password' && data && 'temporaryPassword' in data) setSecret({ name: v.user.fullName, password: data.temporaryPassword }); } , successMessage: (_d, v) => (v.kind === '2fa' ? t('employees.twoFactorReset') : t('employees.passwordReset')) },
  );

  const columns: Column<User>[] = [
    { key: 'fullName', header: t('common.name'), sortField: 'fullName', primary: true, cell: (u) => <span><span className="block font-medium">{u.fullName}</span><span className="block text-xs text-muted">{u.email}</span></span> },
    { key: 'employeeId', header: t('employees.employeeId'), sortField: 'employeeId', cell: (u) => <span className="tabular">{u.employeeId}</span> },
    { key: 'company', header: t('common.company'), cell: (u) => u.company.name, hideOnMobile: true },
    { key: 'department', header: t('common.department'), cell: (u) => u.department?.name ?? '—' },
    { key: 'roles', header: t('employees.roles'), cell: (u) => <span className="flex flex-wrap gap-1">{u.roles.map((r) => <Badge key={r.id}>{roleName(r)}</Badge>)}</span> },
    { key: 'status', header: t('common.status'), sortField: 'status', cell: (u) => <StatusBadge status={u.status} label={te('userStatus', u.status)} /> },
    { key: 'lastLoginAt', header: t('employees.lastLogin'), sortField: 'lastLoginAt', cell: (u) => (u.lastLoginAt ? formatRelative(u.lastLoginAt, locale) : t('employees.never')), hideOnMobile: true },
  ];

  return (
    <>
      <PageHeader title={t('nav.employees')} description={t('employees.subtitle')} actions={manage ? <Button onClick={() => openEdit('new')} data-testid="create-button"><Plus aria-hidden className="size-4" />{t('employees.add')}</Button> : undefined} />
      <DataTable
        testId="employees-table"
        caption={t('nav.employees')} columns={columns} rows={query.data?.data} rowKey={(u) => u.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
        empty={{ title: t('employees.empty') }} page={table.page} totalPages={query.data?.meta.totalPages} total={query.data?.meta.total} pageSize={table.pageSize} onPageChange={table.setPage} sort={table.sort} onSortChange={table.setSort}
        onRowClick={(u) => setOpenId(u.id)}
        toolbar={
          <>
            <SearchInput value={table.q} onChange={table.setQ} label={t('employees.search')} />
            <Select aria-label={t('common.status')} className="sm:w-44" value={status} onChange={(e) => { setStatus(e.target.value); table.resetPage(); }} placeholder={t('common.allStatuses')} options={['INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'].map((s) => ({ value: s, label: te('userStatus', s) }))} />
            <Select aria-label={t('employees.roles')} className="sm:w-52" value={role} onChange={(e) => { setRole(e.target.value); table.resetPage(); }} placeholder={t('employees.allRoles')} options={(roles.data ?? []).map((r) => ({ value: r.key, label: roleName(r) }))} />
          </>
        }
        rowActions={(u) => <RowMenu label={t('common.actions')} actions={[
          { key: 'view', label: t('common.viewDetails'), icon: Eye, onSelect: () => setOpenId(u.id) },
          { key: 'edit', label: t('common.edit'), icon: Pencil, hidden: !manage, onSelect: () => openEdit(u) },
          { key: 'reset-password', label: t('employees.resetPassword'), icon: KeyRound, hidden: !manage, onSelect: () => setResetting({ user: u, kind: 'password' }) },
          { key: 'reset-2fa', label: t('employees.reset2fa'), icon: ShieldOff, hidden: !manage || !u.twoFactorEnabled, onSelect: () => setResetting({ user: u, kind: '2fa' }) },
          { key: 'activate', label: t('employees.activate'), icon: UserCheck, hidden: !manage || u.status === 'ACTIVE', onSelect: () => setStatusChange({ user: u, status: 'ACTIVE' }) },
          { key: 'suspend', label: t('employees.suspend'), icon: UserX, hidden: !manage || u.status !== 'ACTIVE', onSelect: () => setStatusChange({ user: u, status: 'SUSPENDED' }) },
          { key: 'deactivate', label: t('employees.deactivate'), icon: UserX, destructive: true, hidden: !manage || u.status === 'DEACTIVATED', onSelect: () => setStatusChange({ user: u, status: 'DEACTIVATED' }) },
        ]} />}
      />

      <EmployeeDrawer id={openId} onClose={() => setOpenId(null)} />

      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={current ? t('employees.edit') : t('employees.add')} size="lg" testId="employee-dialog">
        {editing ? (
          <AutoForm
            key={current?.id ?? 'new'}
            schema={schema}
            defaultValues={{
              employeeId: current?.employeeId ?? '', fullName: current?.fullName ?? '', email: current?.email ?? '', companyId: formCompany ?? '', departmentId: current?.departmentId ?? '', jobTitle: current?.jobTitle ?? '', managerId: current?.managerId ?? '',
              roleKeys: current?.roles.map((r) => r.key) ?? ['employee'], dailyDownloadLimit: current?.dailyDownloadLimit?.toString() ?? '', monthlyDownloadLimit: current?.monthlyDownloadLimit?.toString() ?? '',
            }}
            header={!current ? <Alert tone="info">{t('employees.createHint')}</Alert> : undefined}
            fields={[
              { name: 'fullName', label: t('employees.fullName'), required: true, autoComplete: 'off' },
              { name: 'email', label: t('auth.email'), required: true, type: 'email' },
              { name: 'employeeId', label: t('employees.employeeId'), required: true },
              { name: 'jobTitle', label: t('employees.jobTitle') },
              { name: 'companyId', label: t('common.company'), required: true, type: 'select', options: companies.map((c) => ({ value: c.id, label: c.name })), disabled: companies.length <= 1 },
              { name: 'departmentId', label: t('common.department'), type: 'select', options: departments.options, emptyOption: t('common.none') },
              { name: 'managerId', label: t('employees.manager'), type: 'select', options: directory.options.filter((o) => o.value !== current?.id), emptyOption: t('common.none'), span: 2 },
              { name: 'roleKeys', label: t('employees.roles'), required: true, type: 'checkbox-group', options: (roles.data ?? []).map((r) => ({ value: r.key, label: roleName(r) })), span: 2 },
              { name: 'dailyDownloadLimit', label: t('employees.dailyLimit'), type: 'number', min: 0, hint: t('employees.limitHint') },
              { name: 'monthlyDownloadLimit', label: t('employees.monthlyLimit'), type: 'number', min: 0 },
            ]}
            onCancel={() => setEditing(null)}
            onSubmit={async (v) => {
              const body = { ...v, companyId: v.companyId || formCompany };
              if (current) await api.patch(`/users/${current.id}`, body);
              else {
                const created = await api.post<User & { temporaryPassword?: string }>('/users', body);
                if (created.temporaryPassword) setSecret({ name: created.fullName, password: created.temporaryPassword });
              }
              invalidate('/users');
              setEditing(null);
            }}
          />
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={statusChange !== null} onOpenChange={(o) => { if (!o) setStatusChange(null); }}
        title={statusChange ? t(`employees.statusTitle.${statusChange.status}`, { name: statusChange.user.fullName }) : ''}
        description={statusChange ? t(`employees.statusBody.${statusChange.status}`) : undefined}
        destructive={statusChange?.status !== 'ACTIVE'} loading={changeStatus.isPending}
        onConfirm={() => { if (statusChange) changeStatus.mutate({ id: statusChange.user.id, status: statusChange.status }); }}
      />
      <ConfirmDialog
        open={resetting !== null} onOpenChange={(o) => { if (!o) setResetting(null); }}
        title={resetting ? t(resetting.kind === 'password' ? 'employees.resetPasswordTitle' : 'employees.reset2faTitle', { name: resetting.user.fullName }) : ''}
        description={resetting ? t(resetting.kind === 'password' ? 'employees.resetPasswordBody' : 'employees.reset2faBody') : undefined}
        destructive loading={reset.isPending} onConfirm={() => { if (resetting) reset.mutate(resetting); }}
      />
      <Dialog open={secret !== null} onOpenChange={(o) => { if (!o) setSecret(null); }} title={t('employees.tempPasswordTitle')} description={t('employees.tempPasswordBody', { name: secret?.name ?? '' })} testId="temp-password-dialog"
        footer={<Button onClick={() => setSecret(null)}>{t('common.done')}</Button>}>
        <p className="rounded-xl border border-line bg-surface-2 px-4 py-3 font-mono text-base break-all text-fg select-all" data-testid="temp-password">{secret?.password}</p>
        <Alert tone="warning" className="mt-3">{t('employees.tempPasswordWarning')}</Alert>
      </Dialog>
    </>
  );
}

function EmployeeDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t, te, locale } = useI18n();
  const q = useApiQuery<UserDetail>(id ? `/users/${id}` : null);
  const u = q.data;
  return (
    <Drawer open={id !== null} onOpenChange={(o) => { if (!o) onClose(); }} title={u?.fullName ?? t('employees.details')} description={u ? `${u.jobTitle ?? ''} · ${u.email}` : undefined} testId="employee-drawer">
      {q.error ? <ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /> : !u ? <SkeletonRows /> : (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <StatusBadge status={u.status} label={te('userStatus', u.status)} />
            {u.roles.map((r) => <Badge key={r.id} tone="accent">{t(`roles.names.${r.key}`, undefined, r.name)}</Badge>)}
            <Badge tone={u.twoFactorEnabled ? 'success' : 'neutral'}>{u.twoFactorEnabled ? t('employees.twoFactorOn') : t('employees.twoFactorOff')}</Badge>
          </div>
          <DefList items={[
            { label: t('employees.employeeId'), value: u.employeeId },
            { label: t('common.company'), value: u.company.name },
            { label: t('common.department'), value: u.department?.name ?? '—' },
            { label: t('employees.manager'), value: u.manager?.fullName ?? '—' },
            { label: t('employees.lastLogin'), value: u.lastLoginAt ? formatDateTime(u.lastLoginAt, locale) : t('employees.never') },
            { label: t('employees.downloadLimits'), value: `${u.dailyDownloadLimit ?? '∞'} / ${u.monthlyDownloadLimit ?? '∞'}` },
          ]} />
          <section>
            <h3 className="mb-2 text-sm font-semibold text-fg">{t('employees.credits')}</h3>
            <p className="text-sm text-fg">{t('credits.effectiveAvailable')}: <span className="tabular font-semibold">{formatNumber(u.credits.effectiveAvailable, locale)}</span></p>
            <ul className="mt-2 divide-y divide-line rounded-xl border border-line text-[13px]">
              {u.credits.levels.map((l) => (
                <li key={l.accountId} className="flex items-center justify-between gap-3 px-3 py-2"><span className="text-muted">{te('ownerType', l.level)}</span><span className="tabular text-fg">{formatNumber(l.available, locale)} · {t('credits.usedThisMonth')}: {formatNumber(l.usedThisMonth, locale)}</span></li>
              ))}
            </ul>
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold text-fg">{t('employees.providerAccess')}</h3>
            {u.providerAccess.length === 0 ? <p className="text-sm text-muted">{t('employees.noProviderAccess')}</p> : (
              <ul className="divide-y divide-line rounded-xl border border-line text-[13px]">
                {u.providerAccess.map((a) => (
                  <li key={a.providerKey} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"><span className="font-medium text-fg">{a.providerName}</span><span className="flex items-center gap-2"><span className="text-muted">{te('accessSource', a.source)}</span><StatusBadge status={a.allowed ? 'ACTIVE' : 'DENIED'} label={a.allowed ? t('providers.allowed') : t('providers.denied')} /></span></li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold text-fg">{t('employees.seats')}</h3>
            {u.seats.length === 0 ? <p className="text-sm text-muted">{t('employees.noSeats')}</p> : (
              <ul className="divide-y divide-line rounded-xl border border-line text-[13px]">{u.seats.map((s) => <li key={s.id} className="flex items-center justify-between gap-2 px-3 py-2"><span className="text-fg">{s.subscription.name}</span><span className="text-muted">{s.subscription.provider.name}</span></li>)}</ul>
            )}
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold text-fg">{t('employees.recentActivity')}</h3>
            {u.activity.length === 0 ? <p className="text-sm text-muted">{t('employees.noActivity')}</p> : (
              <ul className="divide-y divide-line rounded-xl border border-line text-[13px]">{u.activity.slice(0, 10).map((a) => <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"><span className="font-mono text-xs text-fg">{a.action}</span><span className="text-muted">{formatDateTime(a.createdAt, locale)}</span></li>)}</ul>
            )}
          </section>
        </div>
      )}
    </Drawer>
  );
}
