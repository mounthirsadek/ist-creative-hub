'use client';

import { useId, useState } from 'react';
import { Eye, Pencil, Plus, ShoppingCart, Trash2, UserMinus, UserPlus } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useApiQuery, useInvalidate, usePagedQuery } from '@/lib/query';
import { useTableState, useUrlParam } from '@/lib/hooks';
import type { Subscription, SubscriptionDetail, SubscriptionInsights } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/card';
import { DataTable, SearchInput, type Column } from '@/components/ui/data-table';
import { Dialog, Drawer } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { RowMenu } from '@/components/ui/menu';
import { AutoForm } from '@/components/ui/auto-form';
import { Select } from '@/components/ui/input';
import { Tabs, TabPanel } from '@/components/ui/tabs';
import { Alert, EmptyState, ErrorState, ProgressBar, SkeletonRows } from '@/components/ui/feedback';
import { useCompanies } from '@/components/layout/company-context';
import { DefList, useDirectory, useProviders } from '@/components/shared';
import { currencyCode, dateNullable, dateReq, num, opt, optNum, req } from '@/lib/zod';
import { formatCurrency, formatDate, formatNumber, toDateInput } from '@/lib/format';

const schema = z.object({
  providerKey: req(), companyId: req(), name: req(160).refine((v) => v.length >= 2, 'validation.tooShort'), type: req(80), accountOwner: req(160), billingPeriod: req(),
  purchasePrice: num({ min: 0 }), renewalPrice: optNum({ min: 0 }), currency: currencyCode, startDate: dateReq, expirationDate: dateReq, renewalDate: dateNullable, paymentStatus: req(),
  autoRenew: z.boolean(), seatsTotal: num({ min: 0, int: true }), apiAvailable: z.boolean(), creditsAvailable: optNum({ min: 0, int: true }), usageLimits: opt(1000), licensingRestrictions: opt(4000),
  coveredCompanyIds: z.array(z.string()).max(50), multiEntityLicenseConfirmed: z.boolean(), notes: opt(4000),
});
const purchaseSchema = z.object({ providerKey: req(), planName: req(160).refine((v) => v.length >= 2, 'validation.tooShort'), seats: num({ min: 1, int: true }), estimatedPrice: optNum({ min: 0 }), currency: currencyCode, justification: req(2000).refine((v) => v.length >= 10, 'validation.tooShort') });

function expiryTone(days: number) { return days < 0 ? 'danger' : days <= 30 ? 'warning' : 'neutral'; }

export default function SubscriptionsPage() {
  const { t, te, locale } = useI18n();
  const { can } = useAuth();
  const manage = can('subscriptions.manage');
  const costs = can('subscriptions.view_costs');
  const table = useTableState();
  const { companies, companyId } = useCompanies();
  const providers = useProviders();
  const [providerKey, setProviderKey] = useState('');
  const [tab, setTab] = useState('list');
  const query = usePagedQuery<Subscription>('/subscriptions', { ...table.params, companyId: companyId ?? undefined, providerKey: providerKey || undefined });
  const invalidate = useInvalidate();
  const [openId, setOpenId] = useUrlParam('id');
  const [editing, setEditing] = useState<Subscription | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Subscription | null>(null);
  const [purchase, setPurchase] = useState(false);
  const remove = useApiMutation((id: string) => api.delete(`/subscriptions/${id}`), { invalidate: ['/subscriptions', '/dashboard'], successMessage: t('subscriptions.deleted'), onSuccess: () => setDeleting(null) });
  const current = editing && editing !== 'new' ? editing : null;
  const providerOptions = (providers.data ?? []).map((p) => ({ value: p.key, label: p.name }));

  const columns: Column<Subscription>[] = [
    { key: 'name', header: t('common.name'), sortField: 'name', primary: true, cell: (s) => <span><span className="block font-medium">{s.name}</span><span className="block text-xs text-muted">{s.type}</span></span> },
    { key: 'provider', header: t('common.provider'), cell: (s) => s.provider.name },
    { key: 'company', header: t('common.company'), cell: (s) => s.company.name, hideOnMobile: true },
    { key: 'seats', header: t('subscriptions.seats'), cell: (s) => <span className="tabular whitespace-nowrap">{s.seatsAssigned} / {s.seatsTotal}{s.mySeat ? <Badge tone="accent" className="ms-2">{t('subscriptions.mySeat')}</Badge> : null}</span> },
    ...(costs ? [{ key: 'price', header: t('subscriptions.price'), align: 'end' as const, cell: (s: Subscription) => (s.purchasePrice !== undefined ? <span className="whitespace-nowrap">{formatCurrency(s.purchasePrice, s.currency, locale)} <span className="text-xs text-muted">/ {te('billingPeriod', s.billingPeriod)}</span></span> : '—') },
      { key: 'payment', header: t('subscriptions.payment'), cell: (s: Subscription) => (s.paymentStatus ? <StatusBadge status={s.paymentStatus} label={te('paymentStatus', s.paymentStatus)} /> : '—'), hideOnMobile: true }] : []),
    { key: 'expiration', header: t('subscriptions.expires'), sortField: 'expirationDate', cell: (s) => <span className="whitespace-nowrap">{formatDate(s.expirationDate, locale)} <Badge tone={expiryTone(s.daysUntilExpiration)}>{s.daysUntilExpiration < 0 ? t('subscriptions.expired') : t('common.daysLeft', { n: s.daysUntilExpiration })}</Badge></span> },
  ];

  return (
    <>
      <PageHeader title={t('nav.subscriptions')} description={t('subscriptions.subtitle')} actions={
        <>
          <Button variant="outline" onClick={() => setPurchase(true)} data-testid="purchase-request"><ShoppingCart aria-hidden className="size-4" />{t('subscriptions.requestPurchase')}</Button>
          {manage ? <Button onClick={() => setEditing('new')} data-testid="create-button"><Plus aria-hidden className="size-4" />{t('subscriptions.add')}</Button> : null}
        </>
      } />
      <Tabs label={t('nav.subscriptions')} value={tab} onValueChange={setTab} tabs={[{ value: 'list', label: t('subscriptions.listTab') }, { value: 'insights', label: t('subscriptions.insightsTab'), hidden: !costs }]}>
        <TabPanel value="list">
          <DataTable
            testId="subscriptions-table"
            caption={t('nav.subscriptions')} columns={columns} rows={query.data?.data} rowKey={(s) => s.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
            empty={{ title: t('subscriptions.empty'), description: t('subscriptions.emptyHint') }} page={table.page} totalPages={query.data?.meta.totalPages} total={query.data?.meta.total} pageSize={table.pageSize} onPageChange={table.setPage} sort={table.sort} onSortChange={table.setSort}
            onRowClick={(s) => setOpenId(s.id)}
            toolbar={
              <>
                <SearchInput value={table.q} onChange={table.setQ} label={t('subscriptions.search')} />
                <Select aria-label={t('common.provider')} className="sm:w-52" value={providerKey} onChange={(e) => { setProviderKey(e.target.value); table.resetPage(); }} placeholder={t('common.allProviders')} options={providerOptions} />
              </>
            }
            rowActions={(s) => <RowMenu label={t('common.actions')} actions={[
              { key: 'view', label: t('common.viewDetails'), icon: Eye, onSelect: () => setOpenId(s.id) },
              { key: 'edit', label: t('common.edit'), icon: Pencil, hidden: !manage, onSelect: () => setEditing(s) },
              { key: 'delete', label: t('common.delete'), icon: Trash2, destructive: true, hidden: !manage, onSelect: () => setDeleting(s) },
            ]} />}
          />
        </TabPanel>
        {costs ? <TabPanel value="insights"><Insights /></TabPanel> : null}
      </Tabs>

      <SubscriptionDrawer id={openId} onClose={() => setOpenId(null)} manage={manage} costs={costs} />

      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={current ? t('subscriptions.edit') : t('subscriptions.add')} size="xl" testId="subscription-dialog">
        {editing ? (
          <AutoForm
            key={current?.id ?? 'new'}
            schema={schema}
            defaultValues={{
              providerKey: current?.provider.key ?? providerOptions[0]?.value ?? '', companyId: current?.companyId ?? companyId ?? companies[0]?.id ?? '', name: current?.name ?? '', type: current?.type ?? '', accountOwner: current?.accountOwner ?? '', billingPeriod: current?.billingPeriod ?? 'MONTHLY',
              purchasePrice: current?.purchasePrice?.toString() ?? '', renewalPrice: current?.renewalPrice?.toString() ?? '', currency: current?.currency ?? 'USD', startDate: toDateInput(current?.startDate), expirationDate: toDateInput(current?.expirationDate), renewalDate: toDateInput(current?.renewalDate),
              paymentStatus: current?.paymentStatus ?? 'PAID', autoRenew: current?.autoRenew ?? false, seatsTotal: current?.seatsTotal.toString() ?? '1', apiAvailable: current?.apiAvailable ?? false, creditsAvailable: current?.creditsAvailable?.toString() ?? '', usageLimits: current?.usageLimits ?? '',
              licensingRestrictions: current?.licensingRestrictions ?? '', coveredCompanyIds: current?.coveredCompanyIds ?? [], multiEntityLicenseConfirmed: current?.multiEntityLicenseConfirmed ?? false, notes: current?.notes ?? '',
            }}
            fields={[
              { name: 'name', label: t('common.name'), required: true },
              { name: 'type', label: t('subscriptions.planType'), required: true, placeholder: 'Teams' },
              { name: 'providerKey', label: t('common.provider'), required: true, type: 'select', options: providerOptions },
              { name: 'companyId', label: t('subscriptions.owningCompany'), required: true, type: 'select', options: companies.map((c) => ({ value: c.id, label: c.name })) },
              { name: 'accountOwner', label: t('subscriptions.accountOwner'), required: true, hint: t('subscriptions.accountOwnerHint') },
              { name: 'billingPeriod', label: t('subscriptions.billingPeriod'), type: 'select', options: ['MONTHLY', 'ANNUAL'].map((v) => ({ value: v, label: te('billingPeriod', v) })) },
              { name: 'purchasePrice', label: t('subscriptions.purchasePrice'), required: true, type: 'number', min: 0, step: 'any' },
              { name: 'renewalPrice', label: t('subscriptions.renewalPrice'), type: 'number', min: 0, step: 'any' },
              { name: 'currency', label: t('common.currency'), required: true, type: 'select', options: ['USD', 'AED', 'EUR', 'GBP', 'SAR', 'EGP'].map((c) => ({ value: c, label: c })) },
              { name: 'paymentStatus', label: t('subscriptions.payment'), type: 'select', options: ['PAID', 'PENDING', 'OVERDUE', 'CANCELLED', 'TRIAL'].map((v) => ({ value: v, label: te('paymentStatus', v) })) },
              { name: 'startDate', label: t('subscriptions.startDate'), required: true, type: 'date' },
              { name: 'expirationDate', label: t('subscriptions.expires'), required: true, type: 'date' },
              { name: 'renewalDate', label: t('subscriptions.renewalDate'), type: 'date' },
              { name: 'seatsTotal', label: t('subscriptions.seatsTotal'), required: true, type: 'number', min: 0 },
              { name: 'creditsAvailable', label: t('subscriptions.creditsAvailable'), type: 'number', min: 0 },
              { name: 'usageLimits', label: t('subscriptions.usageLimits') },
              { name: 'autoRenew', label: t('subscriptions.autoRenew'), type: 'switch' },
              { name: 'apiAvailable', label: t('subscriptions.apiAvailable'), type: 'switch' },
              { name: 'coveredCompanyIds', label: t('subscriptions.coveredCompanies'), type: 'checkbox-group', options: companies.map((c) => ({ value: c.id, label: c.name })), span: 2, hint: t('subscriptions.coveredHint') },
              { name: 'multiEntityLicenseConfirmed', label: t('subscriptions.multiEntity'), type: 'switch', span: 2, hint: t('subscriptions.multiEntityHint') },
              { name: 'licensingRestrictions', label: t('subscriptions.licensingRestrictions'), type: 'textarea', span: 2 },
              { name: 'notes', label: t('common.notes'), type: 'textarea', span: 2 },
            ]}
            onCancel={() => setEditing(null)}
            onSubmit={async (v) => {
              const body = { ...v, usageLimits: v.usageLimits ?? '', licensingRestrictions: v.licensingRestrictions ?? '', notes: v.notes ?? '' };
              if (current) await api.patch(`/subscriptions/${current.id}`, body);
              else await api.post('/subscriptions', body);
              invalidate('/subscriptions', '/dashboard');
              setEditing(null);
            }}
          />
        ) : null}
      </Dialog>
      <Dialog open={purchase} onOpenChange={setPurchase} title={t('subscriptions.requestPurchase')} description={t('subscriptions.purchaseHint')} size="lg" testId="purchase-dialog">
        <AutoForm
          schema={purchaseSchema}
          defaultValues={{ providerKey: providerOptions[0]?.value ?? '', planName: '', seats: '1', estimatedPrice: '', currency: 'USD', justification: '' }}
          fields={[
            { name: 'providerKey', label: t('common.provider'), required: true, type: 'select', options: providerOptions },
            { name: 'planName', label: t('subscriptions.planName'), required: true },
            { name: 'seats', label: t('subscriptions.seats'), required: true, type: 'number', min: 1 },
            { name: 'estimatedPrice', label: t('subscriptions.estimatedPrice'), type: 'number', min: 0, step: 'any' },
            { name: 'currency', label: t('common.currency'), type: 'select', options: ['USD', 'AED', 'EUR'].map((c) => ({ value: c, label: c })) },
            { name: 'justification', label: t('common.justification'), required: true, type: 'textarea', span: 2, hint: t('subscriptions.justificationHint') },
          ]}
          submitLabel={t('credits.submitRequest')}
          onCancel={() => setPurchase(false)}
          onSubmit={async (v) => {
            await api.post('/subscriptions/purchase-requests', { ...v, estimatedPrice: v.estimatedPrice ?? undefined });
            invalidate('/approvals');
            setPurchase(false);
          }}
        />
      </Dialog>
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null); }} title={t('subscriptions.deleteTitle', { name: deleting?.name ?? '' })} description={t('subscriptions.deleteBody')} destructive confirmLabel={t('common.delete')} loading={remove.isPending} onConfirm={() => { if (deleting) remove.mutate(deleting.id); }} />
    </>
  );
}

function SubscriptionDrawer({ id, onClose, manage, costs }: { id: string | null; onClose: () => void; manage: boolean; costs: boolean }) {
  const { t, te, locale } = useI18n();
  const uid = useId();
  const q = useApiQuery<SubscriptionDetail>(id ? `/subscriptions/${id}` : null);
  const s = q.data;
  const directory = useDirectory();
  const [userId, setUserId] = useState('');
  const inv = ['/subscriptions', '/users', '/dashboard'];
  const assign = useApiMutation(() => api.post(`/subscriptions/${id}/seats`, { userId }), { invalidate: inv, successMessage: t('subscriptions.seatAssigned'), onSuccess: () => setUserId('') });
  const release = useApiMutation((seatId: string) => api.delete(`/subscriptions/${id}/seats/${seatId}`), { invalidate: inv, successMessage: t('subscriptions.seatReleased') });
  const seated = new Set((s?.seats ?? []).filter((x) => !x.releasedAt).map((x) => x.userId));
  return (
    <Drawer open={id !== null} onOpenChange={(o) => { if (!o) onClose(); }} title={s?.name ?? t('subscriptions.details')} description={s ? `${s.provider.name} · ${s.company.name}` : undefined} testId="subscription-drawer">
      {q.error ? <ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /> : !s ? <SkeletonRows /> : (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <Badge tone={expiryTone(s.daysUntilExpiration)}>{s.daysUntilExpiration < 0 ? t('subscriptions.expired') : t('common.daysLeft', { n: s.daysUntilExpiration })}</Badge>
            {s.paymentStatus ? <StatusBadge status={s.paymentStatus} label={te('paymentStatus', s.paymentStatus)} /> : null}
            {s.autoRenew !== undefined ? <Badge>{s.autoRenew ? t('subscriptions.autoRenewOn') : t('subscriptions.autoRenewOff')}</Badge> : null}
            {s.apiAvailable ? <Badge tone="info">{t('subscriptions.apiAvailable')}</Badge> : null}
          </div>
          <DefList items={[
            { label: t('subscriptions.planType'), value: s.type },
            { label: t('subscriptions.billingPeriod'), value: te('billingPeriod', s.billingPeriod) },
            { label: t('subscriptions.purchasePrice'), value: s.purchasePrice !== undefined ? formatCurrency(s.purchasePrice, s.currency, locale) : null, hidden: !costs },
            { label: t('subscriptions.renewalPrice'), value: s.renewalPrice != null ? formatCurrency(s.renewalPrice, s.currency, locale) : '—', hidden: !costs },
            { label: t('subscriptions.accountOwner'), value: s.accountOwner, hidden: !costs },
            { label: t('subscriptions.startDate'), value: formatDate(s.startDate, locale) },
            { label: t('subscriptions.expires'), value: formatDate(s.expirationDate, locale) },
            { label: t('subscriptions.renewalDate'), value: formatDate(s.renewalDate, locale) },
            { label: t('subscriptions.creditsAvailable'), value: s.creditsAvailable !== null ? formatNumber(s.creditsAvailable, locale) : '—' },
            { label: t('subscriptions.usageLimits'), value: s.usageLimits ?? '—' },
          ]} />
          {!costs ? <p className="text-xs text-muted">{t('dashboard.costHidden')}</p> : null}
          {s.licensingRestrictions ? <Alert tone="warning" title={t('subscriptions.licensingRestrictions')}>{s.licensingRestrictions}</Alert> : null}
          {s.coveredCompanyIds.length > 0 && !s.multiEntityLicenseConfirmed ? <Alert tone="warning">{t('subscriptions.multiEntityWarning')}</Alert> : null}
          {s.notes ? <p className="text-sm leading-6 text-muted">{s.notes}</p> : null}
          <section>
            <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold text-fg">{t('subscriptions.seats')}</h3><span className="tabular text-[13px] text-muted">{s.seatsAssigned} / {s.seatsTotal}</span></div>
            <ProgressBar value={s.seatsAssigned} max={Math.max(1, s.seatsTotal)} label={t('subscriptions.seatsUsed')} tone={s.seatsAvailable === 0 ? 'warning' : 'accent'} />
            {s.seats.filter((x) => !x.releasedAt).length === 0 ? <EmptyState title={t('subscriptions.noSeats')} className="py-6" /> : (
              <ul className="mt-3 divide-y divide-line rounded-xl border border-line" data-testid="seat-list">
                {s.seats.filter((x) => !x.releasedAt).map((seat) => (
                  <li key={seat.id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-fg">{seat.user.fullName}</p><p className="truncate text-xs text-muted">{seat.user.email} · {formatDate(seat.assignedAt, locale)}</p></div>
                    {seat.user.status !== 'ACTIVE' ? <StatusBadge status={seat.user.status} label={te('userStatus', seat.user.status)} /> : null}
                    {manage ? <Button variant="ghost" size="sm" loading={release.isPending && release.variables === seat.id} onClick={() => release.mutate(seat.id)} aria-label={t('subscriptions.releaseSeatFor', { name: seat.user.fullName })}><UserMinus aria-hidden className="size-4" />{t('subscriptions.release')}</Button> : null}
                  </li>
                ))}
              </ul>
            )}
            {manage && s.seatsAvailable > 0 ? (
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1"><label htmlFor={`${uid}-seat`} className="mb-1.5 block text-[13px] font-medium text-fg">{t('subscriptions.assignSeat')}</label>
                  <Select id={`${uid}-seat`} value={userId} onChange={(e) => setUserId(e.target.value)} placeholder={t('subscriptions.selectEmployee')} options={directory.options.filter((o) => !seated.has(o.value))} data-testid="seat-user" /></div>
                <Button disabled={!userId} loading={assign.isPending} onClick={() => assign.mutate()} data-testid="seat-assign"><UserPlus aria-hidden className="size-4" />{t('subscriptions.assign')}</Button>
              </div>
            ) : null}
          </section>
        </div>
      )}
    </Drawer>
  );
}

function Insights() {
  const { t, locale } = useI18n();
  const q = useApiQuery<SubscriptionInsights>('/subscriptions/insights');
  if (q.error) return <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /></Card>;
  if (!q.data) return <Card><CardBody className="pt-5"><SkeletonRows /></CardBody></Card>;
  const d = q.data;
  const waste = d.subscriptions.reduce((a, s) => a + (s.estimatedWasteBase ?? 0), 0);
  const idle = d.subscriptions.reduce((a, s) => a + s.seatsIdle60d + s.seatsUnassigned, 0);
  return (
    <div className="space-y-4" data-testid="subscription-insights">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label={t('subscriptions.totalMonthly')} value={formatCurrency(d.totalMonthlyCostBase, d.baseCurrency, locale)} hint={t('subscriptions.normalisedHint', { currency: d.baseCurrency })} />
        <StatCard label={t('subscriptions.estimatedWaste')} tone="warning" value={formatCurrency(waste, d.baseCurrency, locale)} hint={t('subscriptions.wasteHint')} />
        <StatCard label={t('subscriptions.unusedSeats')} value={formatNumber(idle, locale)} hint={t('subscriptions.unusedSeatsHint')} />
      </div>
      <Card>
        <CardHeader title={t('subscriptions.costPerSeat')} description={t('subscriptions.insightsEstimateNote')} />
        <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={t('subscriptions.costPerSeat')}>
          <table className="w-full min-w-max text-sm">
            <thead><tr className="border-y border-line bg-surface-2/60 text-xs text-muted uppercase">
              {[t('common.name'), t('subscriptions.monthlyCost'), t('subscriptions.seats'), t('subscriptions.unassigned'), t('subscriptions.idle60'), t('subscriptions.perSeat'), t('subscriptions.perActiveSeat'), t('subscriptions.estimatedWaste')].map((h, i) => <th key={h} scope="col" className={`h-10 px-4 font-semibold whitespace-nowrap ${i === 0 ? 'text-start' : 'text-end'}`}>{h}</th>)}
            </tr></thead>
            <tbody>
              {d.subscriptions.map((s) => (
                <tr key={s.id} className="border-b border-line last:border-0">
                  <th scope="row" className="px-4 py-3 text-start font-medium text-fg">{s.name}<span className="block text-xs font-normal text-muted">{s.provider} · {s.company}</span></th>
                  <td className="tabular px-4 py-3 text-end">{s.monthlyCostBase !== null ? formatCurrency(s.monthlyCostBase, s.baseCurrency, locale) : formatCurrency(s.monthlyCost, s.currency, locale)}</td>
                  <td className="tabular px-4 py-3 text-end">{s.seatsAssigned} / {s.seatsTotal}</td>
                  <td className="tabular px-4 py-3 text-end">{s.seatsUnassigned}</td>
                  <td className="tabular px-4 py-3 text-end">{s.seatsIdle60d}</td>
                  <td className="tabular px-4 py-3 text-end">{s.costPerSeatBase !== null ? formatCurrency(s.costPerSeatBase, s.baseCurrency, locale) : '—'}</td>
                  <td className="tabular px-4 py-3 text-end">{s.costPerActiveSeatBase !== null ? formatCurrency(s.costPerActiveSeatBase, s.baseCurrency, locale) : '—'}</td>
                  <td className="tabular px-4 py-3 text-end">{s.estimatedWasteBase !== null ? <span>{formatCurrency(s.estimatedWasteBase, s.baseCurrency, locale)} <Badge tone="warning">{t('common.estimated')}</Badge></span> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
