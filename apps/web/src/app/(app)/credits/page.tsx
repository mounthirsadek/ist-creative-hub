'use client';

import { useState } from 'react';
import { ArrowLeftRight, Coins, Gauge, ListOrdered, Pencil, Plus, PlusCircle, SlidersHorizontal, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage, type Paged } from '@/lib/api';
import { useApiMutation, useApiQuery, useInvalidate, usePagedQuery } from '@/lib/query';
import { useTableState, useUrlParam } from '@/lib/hooks';
import type { Budget, CreditAccount, CreditSummary, CreditTransaction } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/card';
import { DataTable, SearchInput, type Column } from '@/components/ui/data-table';
import { Dialog, Drawer } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { RowMenu } from '@/components/ui/menu';
import { AutoForm } from '@/components/ui/auto-form';
import { Field, Input, Select } from '@/components/ui/input';
import { Tabs, TabPanel } from '@/components/ui/tabs';
import { Alert, EmptyState, ErrorState, ProgressBar, SkeletonRows } from '@/components/ui/feedback';
import { Pagination } from '@/components/ui/pagination';
import { useCompanies } from '@/components/layout/company-context';
import { useAllProjects, useDepartments, useDirectory, useProviders } from '@/components/shared';
import { CreditsDialog } from '@/components/layout/credits-dialog';
import { currencyCode, dateOpt, num, opt, optNum, req } from '@/lib/zod';
import { currentPeriod, formatCurrency, formatDateTime, formatNumber } from '@/lib/format';

const OWNER_TYPES = ['ORGANIZATION', 'COMPANY', 'DEPARTMENT', 'USER', 'PROJECT'];
const reason = req(300).refine((v) => v.length >= 3, 'validation.tooShort');
const allocateSchema = z.object({ amount: num({ min: 1, max: 100_000_000, int: true }), reason, expiresAt: dateOpt });
const addSchema = z.object({ ownerId: req(), amount: num({ min: 1, max: 100_000_000, int: true }), reason });
const adjustSchema = z.object({ delta: num({ min: -100_000_000, max: 100_000_000, int: true }).refine((v) => v !== 0, 'validation.nonZero'), reason });
const limitsSchema = z.object({ monthlyAllocation: optNum({ min: 0, int: true }), dailyLimit: optNum({ min: 0, int: true }), monthlyLimit: optNum({ min: 0, int: true }), lowBalanceThreshold: optNum({ min: 0, int: true }) });
const transferSchema = z.object({ toAccountId: req(), amount: num({ min: 1, int: true }), reason });
const budgetSchema = z.object({
  scopeType: req(), scopeId: req(), providerKey: opt(60), period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'validation.period'), currency: currencyCode, amount: num({ min: 0 }),
  creditLimit: optNum({ min: 0, int: true }), downloadLimit: optNum({ min: 0, int: true }), alertThresholdPct: num({ min: 1, max: 100, int: true }), notes: opt(500),
});

type AccountAction = { kind: 'allocate' | 'adjust' | 'limits' | 'transfer' | 'ledger'; account: CreditAccount };

export default function CreditsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const canAccounts = can('credits.view', 'credits.manage');
  const canBudgets = can('budgets.manage', 'credits.view', 'reports.financial');
  const [tabParam, setTab] = useUrlParam('tab');
  const tabs = [{ value: 'accounts', label: t('credits.accountsTab'), hidden: !canAccounts }, { value: 'budgets', label: t('credits.budgetsTab'), hidden: !canBudgets }, { value: 'mine', label: t('credits.myCredits') }];
  const visible = tabs.filter((x) => !x.hidden).map((x) => x.value);
  const tab = tabParam && visible.includes(tabParam) ? tabParam : visible[0];
  return (
    <>
      <PageHeader title={t('nav.credits')} description={t('credits.subtitle')} />
      <Tabs label={t('nav.credits')} value={tab} onValueChange={setTab} tabs={tabs}>
        {canAccounts ? <TabPanel value="accounts"><Accounts /></TabPanel> : null}
        {canBudgets ? <TabPanel value="budgets"><Budgets /></TabPanel> : null}
        <TabPanel value="mine"><MyCredits /></TabPanel>
      </Tabs>
    </>
  );
}

function Accounts() {
  const { t, te, locale } = useI18n();
  const { can } = useAuth();
  const manage = can('credits.manage');
  const table = useTableState();
  const [ownerType, setOwnerType] = useState('');
  const query = usePagedQuery<CreditAccount>('/credits/accounts', { ...table.params, ownerType: ownerType || undefined });
  const all = useApiQuery<Paged<CreditAccount>>(manage ? '/credits/accounts' : null, { pageSize: 100 });
  const invalidate = useInvalidate();
  const [action, setAction] = useState<AccountAction | null>(null);
  const close = () => setAction(null);
  // A new organisation has no credit accounts at all, so the first one has to be created from here.
  const [addParam, setAddParam] = useUrlParam('add');
  const adding = manage && addParam === '1';
  const [addLevel, setAddLevel] = useState('COMPANY');
  const { companies } = useCompanies();
  const departments = useDepartments();
  const directory = useDirectory();
  const projects = useAllProjects();
  const owners: Record<string, { value: string; label: string }[]> = { COMPANY: companies.map((c) => ({ value: c.id, label: c.name })), DEPARTMENT: departments.options, USER: directory.options, PROJECT: projects.options };
  const done = () => { invalidate('/credits', '/dashboard'); close(); };
  const a = action?.account;

  const columns: Column<CreditAccount>[] = [
    { key: 'owner', header: t('credits.owner'), primary: true, cell: (r) => <span><span className="block font-medium">{r.ownerName}</span>{r.companyName && r.ownerType !== 'COMPANY' ? <span className="block text-xs text-muted">{r.companyName}</span> : null}</span> },
    { key: 'level', header: t('credits.level'), cell: (r) => <Badge>{te('ownerType', r.ownerType)}</Badge> },
    { key: 'balance', header: t('credits.balance'), align: 'end', cell: (r) => formatNumber(r.balance, locale) },
    { key: 'reserved', header: t('credits.reserved'), align: 'end', cell: (r) => formatNumber(r.reserved, locale), hideOnMobile: true },
    { key: 'available', header: t('credits.available'), align: 'end', cell: (r) => <span className="font-semibold">{formatNumber(r.available, locale)}</span> },
    { key: 'used', header: t('credits.usedHeader'), align: 'end', cell: (r) => formatNumber(r.usedThisMonth, locale) },
    { key: 'limits', header: t('credits.limits'), cell: (r) => <span className="tabular text-[13px] whitespace-nowrap text-muted">{t('credits.dailyShort')}: {r.dailyLimit ?? '∞'} · {t('credits.monthlyShort')}: {r.monthlyLimit ?? '∞'}</span>, hideOnMobile: true },
  ];

  return (
    <>
      <DataTable
        testId="credit-accounts"
        caption={t('credits.accountsTab')} columns={columns} rows={query.data?.data} rowKey={(r) => r.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
        empty={{ title: t('credits.noAccounts'), description: manage ? t('credits.noAccountsHint') : undefined }} page={table.page} totalPages={query.data?.meta.totalPages} total={query.data?.meta.total} pageSize={table.pageSize} onPageChange={table.setPage}
        onRowClick={(r) => setAction({ kind: 'ledger', account: r })}
        toolbar={
          <>
            <SearchInput value={table.q} onChange={table.setQ} label={t('credits.searchAccounts')} />
            <Select aria-label={t('credits.level')} className="sm:w-48" value={ownerType} onChange={(e) => { setOwnerType(e.target.value); table.resetPage(); }} placeholder={t('credits.allLevels')} options={OWNER_TYPES.map((o) => ({ value: o, label: te('ownerType', o) }))} />
            {manage ? <Button className="sm:ms-auto" onClick={() => setAddParam('1')} data-testid="credits-add"><Plus aria-hidden className="size-4" />{t('credits.addCredits')}</Button> : null}
          </>
        }
        rowActions={(r) => <RowMenu label={t('common.actions')} actions={[
          { key: 'ledger', label: t('credits.viewLedger'), icon: ListOrdered, onSelect: () => setAction({ kind: 'ledger', account: r }) },
          { key: 'allocate', label: t('credits.allocate'), icon: PlusCircle, hidden: !manage, onSelect: () => setAction({ kind: 'allocate', account: r }) },
          { key: 'adjust', label: t('credits.adjust'), icon: SlidersHorizontal, hidden: !manage, onSelect: () => setAction({ kind: 'adjust', account: r }) },
          { key: 'transfer', label: t('credits.transfer'), icon: ArrowLeftRight, hidden: !manage, onSelect: () => setAction({ kind: 'transfer', account: r }) },
          { key: 'limits', label: t('credits.editLimits'), icon: Gauge, hidden: !manage, onSelect: () => setAction({ kind: 'limits', account: r }) },
        ]} />}
      />

      <Dialog open={adding} onOpenChange={(o) => { if (!o) setAddParam(null); }} title={t('credits.addCredits')} description={t('credits.addHint')} testId="add-credits-dialog">
        {adding ? <AutoForm key={`${addLevel}:${owners[addLevel]?.length ?? 0}`} schema={addSchema} columns={1} onCancel={() => setAddParam(null)} submitLabel={t('credits.addCredits')}
          defaultValues={{ ownerId: owners[addLevel]?.[0]?.value ?? '', amount: '1000', reason: t('credits.addReason') }}
          header={<Field id="add-credits-level" label={t('credits.level')}><Select id="add-credits-level" value={addLevel} onChange={(e) => setAddLevel(e.target.value)} options={Object.keys(owners).map((o) => ({ value: o, label: te('ownerType', o) }))} /></Field>}
          fields={[{ name: 'ownerId', label: t('credits.scope'), required: true, type: 'select', options: owners[addLevel] ?? [], emptyOption: t('credits.selectScope') }, { name: 'amount', label: t('credits.amount'), required: true, type: 'number', min: 1 }, { name: 'reason', label: t('credits.reason'), required: true }]}
          onSubmit={async (v) => {
            const account = await api.put<{ id: string }>('/credits/accounts', { ownerType: addLevel, ownerId: v.ownerId });
            await api.post(`/credits/accounts/${account.id}/allocate`, { amount: v.amount, reason: v.reason });
            setAddParam(null);
            done();
          }} /> : null}
      </Dialog>
      <Dialog open={action?.kind === 'allocate'} onOpenChange={(o) => { if (!o) close(); }} title={t('credits.allocateTitle', { name: a?.ownerName ?? '' })} description={t('credits.allocateHint')} testId="allocate-dialog">
        {action?.kind === 'allocate' && a ? <AutoForm schema={allocateSchema} defaultValues={{ amount: '', reason: '', expiresAt: '' }} onCancel={close} submitLabel={t('credits.allocate')}
          fields={[{ name: 'amount', label: t('credits.amount'), required: true, type: 'number', min: 1 }, { name: 'expiresAt', label: t('credits.expiresAt'), type: 'date' }, { name: 'reason', label: t('credits.reason'), required: true, span: 2 }]}
          onSubmit={async (v) => { await api.post(`/credits/accounts/${a.id}/allocate`, v); done(); }} /> : null}
      </Dialog>
      <Dialog open={action?.kind === 'adjust'} onOpenChange={(o) => { if (!o) close(); }} title={t('credits.adjustTitle', { name: a?.ownerName ?? '' })} description={t('credits.adjustHint')}>
        {action?.kind === 'adjust' && a ? <AutoForm schema={adjustSchema} defaultValues={{ delta: '', reason: '' }} onCancel={close} submitLabel={t('credits.adjust')} columns={1}
          fields={[{ name: 'delta', label: t('credits.delta'), required: true, type: 'number', hint: t('credits.deltaHint') }, { name: 'reason', label: t('credits.reason'), required: true }]}
          onSubmit={async (v) => { await api.post(`/credits/accounts/${a.id}/adjust`, v); done(); }} /> : null}
      </Dialog>
      <Dialog open={action?.kind === 'transfer'} onOpenChange={(o) => { if (!o) close(); }} title={t('credits.transferTitle', { name: a?.ownerName ?? '' })} description={a ? t('credits.transferHint', { n: formatNumber(a.available, locale) }) : undefined}>
        {action?.kind === 'transfer' && a ? <AutoForm schema={transferSchema} defaultValues={{ toAccountId: '', amount: '', reason: '' }} onCancel={close} submitLabel={t('credits.transfer')} columns={1}
          fields={[
            { name: 'toAccountId', label: t('credits.destination'), required: true, type: 'select', emptyOption: t('credits.selectAccount'), options: (all.data?.data ?? []).filter((x) => x.id !== a.id).map((x) => ({ value: x.id, label: `${x.ownerName} (${te('ownerType', x.ownerType)})` })) },
            { name: 'amount', label: t('credits.amount'), required: true, type: 'number', min: 1, max: a.available },
            { name: 'reason', label: t('credits.reason'), required: true },
          ]}
          onSubmit={async (v) => { await api.post('/credits/transfer', { fromAccountId: a.id, ...v }); done(); }} /> : null}
      </Dialog>
      <Dialog open={action?.kind === 'limits'} onOpenChange={(o) => { if (!o) close(); }} title={t('credits.limitsTitle', { name: a?.ownerName ?? '' })} description={t('credits.limitsHint')}>
        {action?.kind === 'limits' && a ? <AutoForm schema={limitsSchema} onCancel={close}
          defaultValues={{ monthlyAllocation: a.monthlyAllocation.toString(), dailyLimit: a.dailyLimit?.toString() ?? '', monthlyLimit: a.monthlyLimit?.toString() ?? '', lowBalanceThreshold: a.lowBalanceThreshold?.toString() ?? '' }}
          fields={[
            { name: 'monthlyAllocation', label: t('credits.monthlyAllocation'), type: 'number', min: 0 }, { name: 'lowBalanceThreshold', label: t('credits.lowBalanceThreshold'), type: 'number', min: 0 },
            { name: 'dailyLimit', label: t('credits.dailyLimit'), type: 'number', min: 0 }, { name: 'monthlyLimit', label: t('credits.monthlyLimit'), type: 'number', min: 0 },
          ]}
          onSubmit={async (v) => { await api.put('/credits/accounts', { ownerType: a.ownerType, ownerId: a.ownerId, ...v, monthlyAllocation: v.monthlyAllocation ?? 0 }); done(); }} /> : null}
      </Dialog>
      <Ledger account={action?.kind === 'ledger' ? a ?? null : null} onClose={close} />
    </>
  );
}

function Ledger({ account, onClose }: { account: CreditAccount | null; onClose: () => void }) {
  const { t, te, locale } = useI18n();
  const [page, setPage] = useState(1);
  const q = usePagedQuery<CreditTransaction>(account ? `/credits/accounts/${account.id}/transactions` : null, { page, pageSize: 20 });
  return (
    <Drawer open={account !== null} onOpenChange={(o) => { if (!o) { setPage(1); onClose(); } }} title={t('credits.ledgerTitle', { name: account?.ownerName ?? '' })} description={t('credits.ledgerHint')} testId="ledger-drawer" width="sm:max-w-2xl">
      {q.error ? <ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /> : !q.data ? <SkeletonRows /> : q.data.data.length === 0 ? <EmptyState icon={Coins} title={t('credits.noTransactions')} /> : (
        <>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {q.data.data.map((tx) => (
              <li key={tx.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-[13px]">
                <Badge tone={tx.amount > 0 ? 'success' : tx.amount < 0 ? 'danger' : 'neutral'}>{te('txType', tx.type)}</Badge>
                {tx.isEstimate ? <Badge tone="warning">{t('common.estimated')}</Badge> : null}
                <span className="min-w-0 flex-1 basis-40 break-words text-fg">{tx.description ?? '—'}</span>
                <span className="tabular font-semibold text-fg" dir="ltr">{tx.amount > 0 ? '+' : ''}{formatNumber(tx.amount, locale)}</span>
                <span className="basis-full text-xs text-muted">{formatDateTime(tx.createdAt, locale)} · {t('credits.balanceAfter', { n: formatNumber(tx.balanceAfter, locale) })}</span>
              </li>
            ))}
          </ul>
          <Pagination className="mt-4" page={page} totalPages={q.data.meta.totalPages} total={q.data.meta.total} pageSize={20} onPageChange={setPage} />
        </>
      )}
    </Drawer>
  );
}

function Budgets() {
  const { t, te, locale } = useI18n();
  const { can } = useAuth();
  const manage = can('budgets.manage');
  const [period, setPeriod] = useState(currentPeriod());
  const validPeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
  const q = useApiQuery<Budget[]>(validPeriod ? '/budgets' : null, { period });
  const invalidate = useInvalidate();
  const { companies } = useCompanies();
  const departments = useDepartments();
  const directory = useDirectory();
  const projects = useAllProjects();
  const providers = useProviders();
  const orgAccount = useApiQuery<Paged<CreditAccount>>(manage ? '/credits/accounts' : null, { ownerType: 'ORGANIZATION', pageSize: 1 });
  const [editing, setEditing] = useState<Budget | 'new' | null>(null);
  const [scopeType, setScopeType] = useState('COMPANY');
  const [deleting, setDeleting] = useState<Budget | null>(null);
  const remove = useApiMutation((id: string) => api.delete(`/budgets/${id}`), { invalidate: ['/budgets', '/dashboard'], successMessage: t('credits.budgetDeleted'), onSuccess: () => setDeleting(null) });
  const current = editing && editing !== 'new' ? editing : null;
  const scopeOptions: Record<string, { value: string; label: string }[]> = {
    ORGANIZATION: (orgAccount.data?.data ?? []).map((a) => ({ value: a.ownerId, label: a.ownerName })),
    COMPANY: companies.map((c) => ({ value: c.id, label: c.name })), DEPARTMENT: departments.options, USER: directory.options, PROJECT: projects.options,
  };
  const open = (b: Budget | 'new') => { setScopeType(b === 'new' ? 'COMPANY' : b.scopeType); setEditing(b); };

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <Field id="budget-period" label={t('common.period')} className="w-44"><Input id="budget-period" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
        {manage ? <Button className="ms-auto" onClick={() => open('new')} data-testid="budget-add"><Plus aria-hidden className="size-4" />{t('credits.addBudget')}</Button> : null}
      </Card>
      {q.error ? <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /></Card> : !q.data ? <Card><CardBody className="pt-5"><SkeletonRows /></CardBody></Card> : q.data.length === 0 ? (
        <Card><EmptyState icon={Gauge} title={t('dashboard.noBudgets')} description={t('dashboard.noBudgetsHint')} /></Card>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2" data-testid="budget-list">
          {q.data.map((b) => (
            <li key={b.id}>
              <Card>
                <CardHeader title={b.scopeName} description={<>{te('ownerType', b.scopeType)}{b.providerKey ? ` · ${providers.data?.find((p) => p.key === b.providerKey)?.name ?? b.providerKey}` : ''} · {b.period}</>}
                  action={manage ? <RowMenu label={t('common.actions')} actions={[{ key: 'edit', label: t('common.edit'), icon: Pencil, onSelect: () => open(b) }, { key: 'delete', label: t('common.delete'), icon: Trash2, destructive: true, onSelect: () => setDeleting(b) }]} /> : undefined} />
                <CardBody>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="tabular text-fg"><span className="text-lg font-semibold">{formatCurrency(b.spentEstimate, b.currency, locale)}</span> / {formatCurrency(b.amount, b.currency, locale)}</span>
                    <span className="flex items-center gap-2"><span className="tabular font-semibold text-fg">{formatNumber(b.utilisationPct, locale, { maximumFractionDigits: 1 })}%</span>{b.spendIsEstimate ? <Badge tone="warning">{t('common.estimated')}</Badge> : null}</span>
                  </div>
                  <ProgressBar className="mt-2" value={b.utilisationPct} label={t('dashboard.budgetUtilisation')} tone={b.utilisationPct >= 100 ? 'danger' : b.utilisationPct >= b.alertThresholdPct ? 'warning' : 'accent'} />
                  <p className="mt-2 text-xs leading-5 text-muted">{t('credits.creditsUsedN', { n: formatNumber(b.creditsUsed, locale) })}{b.creditLimit !== null ? ` / ${formatNumber(b.creditLimit, locale)}` : ''} · {t('credits.alertAt', { n: b.alertThresholdPct })}{b.downloadLimit !== null ? ` · ${t('credits.downloadLimitN', { n: b.downloadLimit })}` : ''}</p>
                  {b.notes ? <p className="mt-1 text-xs text-muted">{b.notes}</p> : null}
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={current ? t('credits.editBudget') : t('credits.addBudget')} description={t('credits.budgetHint')} size="lg" testId="budget-dialog">
        {editing ? (
          <AutoForm
            key={`${current?.id ?? 'new'}:${scopeType}`}
            schema={budgetSchema}
            defaultValues={{
              scopeType, scopeId: current && current.scopeType === scopeType ? current.scopeId : scopeOptions[scopeType]?.[0]?.value ?? '', providerKey: current?.providerKey ?? '', period: current?.period ?? (validPeriod ? period : currentPeriod()), currency: current?.currency ?? 'AED',
              amount: current?.amount.toString() ?? '', creditLimit: current?.creditLimit?.toString() ?? '', downloadLimit: current?.downloadLimit?.toString() ?? '', alertThresholdPct: current?.alertThresholdPct.toString() ?? '80', notes: current?.notes ?? '',
            }}
            header={<Field id="budget-scope-type" label={t('credits.scopeType')}><Select id="budget-scope-type" value={scopeType} disabled={!!current} onChange={(e) => setScopeType(e.target.value)} options={OWNER_TYPES.map((o) => ({ value: o, label: te('ownerType', o) }))} /></Field>}
            fields={[
              { name: 'scopeId', label: t('credits.scope'), required: true, type: 'select', options: scopeOptions[scopeType] ?? [], emptyOption: t('credits.selectScope'), disabled: !!current },
              { name: 'providerKey', label: t('common.provider'), type: 'select', emptyOption: t('common.allProviders'), options: (providers.data ?? []).map((p) => ({ value: p.key, label: p.name })), disabled: !!current },
              { name: 'period', label: t('common.period'), required: true, type: 'month', disabled: !!current },
              { name: 'currency', label: t('common.currency'), required: true, type: 'select', options: ['AED', 'USD', 'EUR'].map((c) => ({ value: c, label: c })) },
              { name: 'amount', label: t('credits.budgetAmount'), required: true, type: 'number', min: 0, step: 'any' },
              { name: 'alertThresholdPct', label: t('credits.alertThreshold'), required: true, type: 'number', min: 1, max: 100 },
              { name: 'creditLimit', label: t('credits.creditLimit'), type: 'number', min: 0 },
              { name: 'downloadLimit', label: t('credits.downloadLimit'), type: 'number', min: 0 },
              { name: 'notes', label: t('common.notes'), type: 'textarea', span: 2 },
            ]}
            onCancel={() => setEditing(null)}
            onSubmit={async (v) => { await api.put('/budgets', { ...v, scopeType }); invalidate('/budgets', '/dashboard'); setEditing(null); }}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null); }} title={t('credits.deleteBudgetTitle', { name: deleting?.scopeName ?? '' })} destructive confirmLabel={t('common.delete')} loading={remove.isPending} onConfirm={() => { if (deleting) remove.mutate(deleting.id); }} />
    </div>
  );
}

function MyCredits() {
  const { t, te, locale } = useI18n();
  const q = useApiQuery<CreditSummary>('/credits/me');
  const [requesting, setRequesting] = useState(false);
  if (q.error) return <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /></Card>;
  if (!q.data) return <Card><CardBody className="pt-5"><SkeletonRows /></CardBody></Card>;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard icon={Coins} tone="accent" label={t('credits.effectiveAvailable')} value={formatNumber(q.data.effectiveAvailable, locale)} hint={t('credits.effectiveHint')} testId="my-credits" />
        <Card className="flex items-center justify-between gap-3 p-4"><p className="text-sm leading-6 text-muted">{t('credits.requestHint')}</p><Button onClick={() => setRequesting(true)} data-testid="request-credits">{t('credits.requestMore')}</Button></Card>
      </div>
      {!q.data.hasAllocation ? <Alert tone="info">{t('credits.noAllocation')}</Alert> : null}
      <Card>
        <CardHeader title={t('credits.levelsTitle')} description={t('credits.myCreditsHint')} />
        <CardBody>
          <ul className="divide-y divide-line">
            {q.data.levels.map((l) => (
              <li key={l.accountId} className="grid gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[10rem_1fr] sm:items-center">
                <Badge className="justify-self-start">{te('ownerType', l.level)}</Badge>
                <div>
                  <div className="flex flex-wrap justify-between gap-2 text-sm"><span className="tabular font-semibold text-fg">{formatNumber(l.available, locale)} {t('credits.available')}</span><span className="tabular text-muted">{t('credits.usedThisMonth')}: {formatNumber(l.usedThisMonth, locale)}{l.reserved ? ` · ${t('credits.reservedN', { n: formatNumber(l.reserved, locale) })}` : ''}</span></div>
                  {l.monthlyLimit !== null ? <ProgressBar className="mt-1.5" value={l.usedThisMonth} max={Math.max(1, l.monthlyLimit)} label={t('credits.monthlyLimit')} /> : null}
                  <p className="mt-1 text-xs text-muted">{t('credits.dailyShort')}: {l.dailyLimit !== null ? `${formatNumber(l.usedToday, locale)} / ${formatNumber(l.dailyLimit, locale)}` : '∞'} · {t('credits.monthlyShort')}: {l.monthlyLimit !== null ? formatNumber(l.monthlyLimit, locale) : '∞'}</p>
                </div>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
      <CreditsDialog open={requesting} onOpenChange={setRequesting} />
    </div>
  );
}
