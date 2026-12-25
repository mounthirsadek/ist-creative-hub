'use client';

import { useState } from 'react';
import { Eye, KeyRound, Pencil, Plus, ShieldOff, UserCheck, UserX } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage, type Paged } from '@/lib/api';
import { useApiMutation, useApiQuery, useInvalidate, usePagedQuery } from '@/lib/query';
import { useTableState, useUrlParam } from '@/lib/hooks';
import type { CreditTransaction, User, UserDetail } from '@/lib/types';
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
import { DefList } from '@/components/shared';
import { email, opt, optNum, req } from '@/lib/zod';
import { ACCESS_SWITCHES, applySwitches, canManageAccount, DEFAULT_ACCESS, switchesOn, switchState } from '@/lib/access';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format';

const credit = () => optNum({ min: 0, max: 100_000_000, int: true });
const limit = () => optNum({ min: 0, int: true });
const schema = z.object({
  fullName: req(160).refine((v) => v.length >= 2, 'validation.tooShort'), email, jobTitle: opt(120), employeeId: opt(40),
  accountType: z.enum(['employee', 'admin']), use: z.array(z.string()), manage: z.array(z.string()),
  credits: credit(), monthlyCredits: credit(), dailyDownloadLimit: limit(), monthlyDownloadLimit: limit(),
});

export default function EmployeesPage() {
  const { t, te, locale } = useI18n();
  const { can, user: me } = useAuth();
  const manage = can('employees.manage');
  const table = useTableState();
  const [status, setStatus] = useState('');
  const query = usePagedQuery<User>('/users', { ...table.params, status: status || undefined });
  const invalidate = useInvalidate();
  const [openId, setOpenId] = useUrlParam('id');
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [statusChange, setStatusChange] = useState<{ user: User; status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED' } | null>(null);
  const [resetting, setResetting] = useState<{ user: User; kind: 'password' | '2fa' } | null>(null);
  const [secret, setSecret] = useState<{ name: string; password: string } | null>(null);
  const current = editing && editing !== 'new' ? editing : null;
  const canCredits = can('credits.manage');
  const seesCredits = canCredits || can('credits.view');
  const mayEdit = (u: User) => manage && !!me && canManageAccount(me, u);
  /** Nobody changes their own access; only administrators change their own credits and limits. */
  const self = !!current && current.id === me?.id;
  const accessOptions = (group: 'use' | 'manage') => ACCESS_SWITCHES.filter((s) => s.group === group).map((s) => ({
    value: s.key, label: t(`access.${s.key}.label`), disabled: !me?.isAdmin && ![...s.own, ...(s.needs ?? [])].every((p) => can(p)),
    hint: current && switchState(s, current.permissions) === 'partial' ? t('access.partial') : t(`access.${s.key}.hint`),
  }));

  const initialAccess = current ? switchesOn(current.permissions) : [...DEFAULT_ACCESS].filter((k) => accessOptions('use').some((o) => o.value === k && !o.disabled));
  const initialCredits = current ? String(current.credits?.available ?? 0) : '100';

  const changeStatus = useApiMutation((v: { id: string; status: string }) => api.post(`/users/${v.id}/status`, { status: v.status }), { invalidate: ['/users'], successMessage: t('employees.statusUpdated'), onSuccess: () => setStatusChange(null) });
  const reset = useApiMutation(
    async (v: { user: User; kind: 'password' | '2fa' }) => (v.kind === 'password' ? api.post<{ temporaryPassword: string }>(`/users/${v.user.id}/reset-password`) : api.post<null>(`/users/${v.user.id}/reset-2fa`)),
    { invalidate: ['/users'], onSuccess: (data, v) => { setResetting(null); if (v.kind === 'password' && data && 'temporaryPassword' in data) setSecret({ name: v.user.fullName, password: data.temporaryPassword }); } , successMessage: (_d, v) => (v.kind === '2fa' ? t('employees.twoFactorReset') : t('employees.passwordReset')) },
  );

  const columns: Column<User>[] = [
    { key: 'fullName', header: t('common.name'), sortField: 'fullName', primary: true, cell: (u) => <span><span className="block font-medium">{u.fullName}</span><span className="block text-xs text-muted">{u.email}</span></span> },
    { key: 'jobTitle', header: t('employees.jobTitle'), cell: (u) => u.jobTitle ?? '—', hideOnMobile: true },
    { key: 'type', header: t('employees.accountType'), cell: (u) => <Badge tone={u.isAdmin ? 'accent' : 'neutral'}>{u.isAdmin ? t('employees.administrator') : t('employees.employee')}</Badge> },
    ...(seesCredits ? [{ key: 'credits', header: t('common.credits'), cell: (u: User) => <span className="tabular font-medium">{formatNumber(u.credits?.available ?? 0, locale)}</span> }] : []),
    { key: 'status', header: t('common.status'), sortField: 'status', cell: (u) => <StatusBadge status={u.status} label={te('userStatus', u.status)} /> },
    { key: 'lastLoginAt', header: t('employees.lastLogin'), sortField: 'lastLoginAt', cell: (u) => (u.lastLoginAt ? formatRelative(u.lastLoginAt, locale) : t('employees.never')), hideOnMobile: true },
  ];

  return (
    <>
      <PageHeader title={t('nav.employees')} description={t('employees.subtitle')} actions={manage ? <Button onClick={() => setEditing('new')} data-testid="create-button"><Plus aria-hidden className="size-4" />{t('employees.add')}</Button> : undefined} />
      <DataTable
        testId="employees-table"
        caption={t('nav.employees')} columns={columns} rows={query.data?.data} rowKey={(u) => u.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
        empty={{ title: t('employees.empty') }} page={table.page} totalPages={query.data?.meta.totalPages} total={query.data?.meta.total} pageSize={table.pageSize} onPageChange={table.setPage} sort={table.sort} onSortChange={table.setSort}
        onRowClick={(u) => setOpenId(u.id)}
        toolbar={
          <>
            <SearchInput value={table.q} onChange={table.setQ} label={t('employees.search')} />
            <Select aria-label={t('common.status')} className="sm:w-44" value={status} onChange={(e) => { setStatus(e.target.value); table.resetPage(); }} placeholder={t('common.allStatuses')} options={['INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'].map((s) => ({ value: s, label: te('userStatus', s) }))} />
          </>
        }
        rowActions={(u) => <RowMenu label={t('common.actions')} actions={[
          { key: 'view', label: t('common.viewDetails'), icon: Eye, onSelect: () => setOpenId(u.id) },
          { key: 'edit', label: t('common.edit'), icon: Pencil, hidden: !mayEdit(u), onSelect: () => setEditing(u) },
          { key: 'reset-password', label: t('employees.resetPassword'), icon: KeyRound, hidden: !mayEdit(u), onSelect: () => setResetting({ user: u, kind: 'password' }) },
          { key: 'reset-2fa', label: t('employees.reset2fa'), icon: ShieldOff, hidden: !mayEdit(u) || !u.twoFactorEnabled, onSelect: () => setResetting({ user: u, kind: '2fa' }) },
          { key: 'activate', label: t('employees.activate'), icon: UserCheck, hidden: !mayEdit(u) || u.status === 'ACTIVE', onSelect: () => setStatusChange({ user: u, status: 'ACTIVE' }) },
          { key: 'suspend', label: t('employees.suspend'), icon: UserX, hidden: !mayEdit(u) || u.status !== 'ACTIVE', onSelect: () => setStatusChange({ user: u, status: 'SUSPENDED' }) },
          { key: 'deactivate', label: t('employees.deactivate'), icon: UserX, destructive: true, hidden: !mayEdit(u) || u.status === 'DEACTIVATED', onSelect: () => setStatusChange({ user: u, status: 'DEACTIVATED' }) },
        ]} />}
      />

      <EmployeeDrawer id={openId} onClose={() => setOpenId(null)} seesCredits={seesCredits} mayEdit={mayEdit} onEdit={(u) => { setOpenId(null); setEditing(u); }} />

      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={current ? t('employees.edit') : t('employees.add')} size="lg" testId="employee-dialog">
        {editing ? (
          <AutoForm
            key={current?.id ?? 'new'}
            schema={schema}
            defaultValues={{
              fullName: current?.fullName ?? '', email: current?.email ?? '', jobTitle: current?.jobTitle ?? '', employeeId: current?.employeeId ?? '', accountType: current?.isAdmin ? 'admin' : 'employee',
              use: initialAccess.filter((k) => ACCESS_SWITCHES.some((s) => s.key === k && s.group === 'use')), manage: initialAccess.filter((k) => ACCESS_SWITCHES.some((s) => s.key === k && s.group === 'manage')),
              credits: initialCredits, monthlyCredits: current?.credits?.monthlyCredits ? String(current.credits.monthlyCredits) : '',
              dailyDownloadLimit: current?.dailyDownloadLimit?.toString() ?? '', monthlyDownloadLimit: current?.monthlyDownloadLimit?.toString() ?? '',
            }}
            header={!current ? <Alert tone="info">{t('employees.createHint')}</Alert> : undefined}
            fields={[
              { name: 'fullName', label: t('employees.fullName'), required: true, autoComplete: 'off' },
              { name: 'email', label: t('auth.email'), required: true, type: 'email' },
              { name: 'jobTitle', label: t('employees.jobTitle'), span: current ? 1 : 2 },
              { name: 'employeeId', label: t('employees.employeeId'), hidden: !current },
              { name: 'accountType', label: t('employees.accountType'), required: true, type: 'select', span: 2, hidden: !me?.isAdmin || self, options: [{ value: 'employee', label: t('employees.employeeOption') }, { value: 'admin', label: t('employees.administratorOption') }] },
              { name: 'credits', label: t('employees.creditsNow'), type: 'number', min: 0, hint: t('employees.creditsNowHint'), hidden: !canCredits || (self && !me?.isAdmin) },
              { name: 'monthlyCredits', label: t('employees.creditsMonthly'), type: 'number', min: 0, hint: t('employees.creditsMonthlyHint'), hidden: !canCredits || (self && !me?.isAdmin) },
              { name: 'use', label: t('access.use'), type: 'checkbox-group', options: accessOptions('use'), span: 2, hidden: self, visible: (v) => v.accountType !== 'admin' },
              { name: 'manage', label: t('access.manage'), type: 'checkbox-group', options: accessOptions('manage'), span: 2, hidden: self, visible: (v) => v.accountType !== 'admin' },
              { name: 'dailyDownloadLimit', label: t('employees.dailyLimit'), type: 'number', min: 0, hint: t('employees.limitHint'), hidden: self && !me?.isAdmin },
              { name: 'monthlyDownloadLimit', label: t('employees.monthlyLimit'), type: 'number', min: 0, hint: t('employees.limitHint'), hidden: self && !me?.isAdmin },
            ]}
            onCancel={() => setEditing(null)}
            onSubmit={async (v) => {
              const { use, manage: management, accountType, credits, monthlyCredits, dailyDownloadLimit, monthlyDownloadLimit, ...profile } = v;
              const ownLimitsLocked = self && !me?.isAdmin;
              const body: Record<string, unknown> = {
                ...profile,
                ...(self ? {} : { ...(me?.isAdmin ? { isAdmin: accountType === 'admin' } : {}), ...(accountType === 'admin' ? {} : { permissions: applySwitches(current?.permissions ?? [], [...use, ...management]) }) }),
                ...(ownLimitsLocked ? {} : { dailyDownloadLimit, monthlyDownloadLimit }),
              };
              if (canCredits && !ownLimitsLocked) {
                // Sent only when edited: credits the person spends while this form is open are not given back by saving it.
                if (credits !== null && String(credits) !== (current ? initialCredits : '')) body.credits = credits;
                if ((monthlyCredits ?? 0) !== (current?.credits?.monthlyCredits ?? 0)) body.monthlyCredits = monthlyCredits ?? 0;
              }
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

function EmployeeDrawer({ id, onClose, seesCredits, mayEdit, onEdit }: { id: string | null; onClose: () => void; seesCredits: boolean; mayEdit: (u: User) => boolean; onEdit: (u: User) => void }) {
  const { t, te, locale } = useI18n();
  const q = useApiQuery<UserDetail>(id ? `/users/${id}` : null);
  const history = useApiQuery<Paged<CreditTransaction>>(id && seesCredits ? `/credits/users/${id}/transactions` : null, { pageSize: 10 });
  const u = q.data;
  return (
    <Drawer open={id !== null} onOpenChange={(o) => { if (!o) onClose(); }} title={u?.fullName ?? t('employees.details')} description={u ? [u.jobTitle, u.email].filter(Boolean).join(' · ') : undefined} testId="employee-drawer">
      {q.error ? <ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /> : !u ? <SkeletonRows /> : (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <StatusBadge status={u.status} label={te('userStatus', u.status)} />
            <Badge tone="accent">{u.isAdmin ? t('employees.administrator') : t('employees.employee')}</Badge>
            <Badge tone={u.twoFactorEnabled ? 'success' : 'neutral'}>{u.twoFactorEnabled ? t('employees.twoFactorOn') : t('employees.twoFactorOff')}</Badge>
            {mayEdit(u) ? <Button size="sm" variant="outline" className="ms-auto" onClick={() => onEdit(u)} data-testid="employee-edit"><Pencil aria-hidden className="size-4" />{t('common.edit')}</Button> : null}
          </div>
          <DefList items={[
            { label: t('employees.employeeId'), value: u.employeeId },
            { label: t('employees.lastLogin'), value: u.lastLoginAt ? formatDateTime(u.lastLoginAt, locale) : t('employees.never') },
            { label: t('employees.downloadLimits'), value: `${u.dailyDownloadLimit ?? '∞'} / ${u.monthlyDownloadLimit ?? '∞'}` },
          ]} />
          {u.credits ? (
            <section>
              <h3 className="mb-2 text-sm font-semibold text-fg">{t('common.credits')}</h3>
              <div className="rounded-xl bg-accent-soft p-4">
                <p className="tabular text-2xl font-semibold text-fg" data-testid="employee-credits">{formatNumber(u.credits.available, locale)}</p>
                <p className="mt-1 text-xs text-fg/70">{t('credits.usedThisMonth', { n: formatNumber(u.credits.usedThisMonth, locale) })}{u.credits.reserved ? ` · ${t('credits.reservedN', { n: formatNumber(u.credits.reserved, locale) })}` : ''}{u.credits.monthlyCredits ? ` · ${t('credits.monthlyN', { n: formatNumber(u.credits.monthlyCredits, locale) })}` : ''}</p>
              </div>
              {history.data?.data.some((tx) => tx.amount !== 0) ? (
                <ul className="mt-2 divide-y divide-line rounded-xl border border-line text-[13px]" aria-label={t('credits.history')}>
                  {history.data.data.filter((tx) => tx.amount !== 0).map((tx) => <li key={tx.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"><span className="text-fg">{te('txType', tx.type)}<span className="block text-xs text-muted">{formatDateTime(tx.createdAt, locale)}</span></span><span className="tabular text-fg" dir="ltr">{tx.amount > 0 ? '+' : ''}{formatNumber(tx.amount, locale)}</span></li>)}
                </ul>
              ) : null}
            </section>
          ) : null}
          <section>
            <h3 className="mb-2 text-sm font-semibold text-fg">{t('employees.access')}</h3>
            {u.isAdmin ? <p className="text-sm text-muted">{t('employees.administratorOption')}</p> : (
              <div className="flex flex-wrap gap-1.5">
                {ACCESS_SWITCHES.filter((s) => switchState(s, u.permissions) !== 'off').map((s) => <Badge key={s.key} tone={switchState(s, u.permissions) === 'on' ? 'success' : 'warning'}>{t(`access.${s.key}.label`)}{switchState(s, u.permissions) === 'partial' ? ` · ${t('access.partialShort')}` : ''}</Badge>)}
                {switchesOn(u.permissions).length === 0 ? <p className="text-sm text-muted">{t('employees.noAccess')}</p> : null}
              </div>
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
