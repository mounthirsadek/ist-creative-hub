'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Activity, AlertTriangle, ArrowRight, Banknote, CalendarClock, ClipboardCheck, Coins, CreditCard, Download, Plug, Sparkles, Users, XCircle } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useApiQuery } from '@/lib/query';
import type { AdminDashboard } from '@/lib/types';
import { useCompanies } from '@/components/layout/company-context';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/card';
import { Alert, EmptyState, ErrorState, ProgressBar, Skeleton } from '@/components/ui/feedback';
import { AreaChartCard, BarChartCard, DonutChartCard } from '@/components/ui/charts';
import { Badge, MockBadge, StatusBadge } from '@/components/ui/badge';
import { Select } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { formatCurrency, formatDate, formatNumber, formatRelative } from '@/lib/format';
import { cn } from '@/lib/cn';

const RANGES = [7, 30, 90] as const;

export function AdminDashboardView() {
  const { t, te, locale } = useI18n();
  const { companyId, companyName } = useCompanies();
  const [days, setDays] = useState<number>(30);
  // Day-aligned window so the query key (and cache) is stable during a session.
  const to = new Date(); to.setUTCHours(23, 59, 59, 999);
  const from = new Date(to.getTime() - days * 86_400_000);
  const { data, isLoading, error, refetch } = useApiQuery<AdminDashboard>('/dashboard/admin', { companyId, from: from.toISOString(), to: to.toISOString() });

  const header = (
    <PageHeader
      title={t('dashboard.adminTitle')}
      description={companyId ? t('dashboard.adminSubtitleCompany', { company: companyName(companyId) }) : t('dashboard.adminSubtitle')}
      actions={
        <div className="w-44">
          <label htmlFor="dash-range" className="sr-only">{t('common.period')}</label>
          <Select id="dash-range" value={String(days)} onChange={(e) => setDays(Number(e.target.value))} options={RANGES.map((d) => ({ value: String(d), label: t('common.lastNDays', { n: d }) }))} />
        </div>
      }
    />
  );

  if (error) return <>{header}<Card><ErrorState title={t('common.loadFailed')} message={errorMessage(error)} onRetry={() => void refetch()} retryLabel={t('common.retry')} /></Card></>;

  const tt = data?.totals;
  const n = (v: number | undefined) => (v === undefined ? '—' : formatNumber(v, locale));
  return (
    <>
      {header}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="admin-stats">
        <StatCard loading={isLoading} icon={Users} label={t('dashboard.activeEmployees')} value={n(tt?.activeEmployees)} hint={t('dashboard.ofTotal', { n: n(tt?.employees) })} />
        <StatCard loading={isLoading} icon={Plug} tone="accent" label={t('dashboard.connectedProviders')} value={n(tt?.connectedProviders)} hint={t('dashboard.ofConfigured', { n: n(tt?.configuredProviders) })} />
        <StatCard loading={isLoading} icon={CreditCard} label={t('dashboard.activeSubscriptions')} value={n(tt?.activeSubscriptions)} />
        <StatCard loading={isLoading} icon={Banknote} label={t('dashboard.monthlyCost')} value={tt?.monthlySubscriptionCost === null || tt?.monthlySubscriptionCost === undefined ? '—' : formatCurrency(tt.monthlySubscriptionCost, tt.baseCurrency, locale)} hint={tt?.monthlySubscriptionCost === null ? t('dashboard.costHidden') : t('dashboard.costHint')} />
        <StatCard loading={isLoading} icon={Coins} tone="accent" label={t('dashboard.creditBalance')} value={n(tt?.creditBalance)} hint={tt ? t('dashboard.balanceLevel', { level: te('ownerType', tt.creditBalanceLevel) }) : undefined} />
        <StatCard loading={isLoading} icon={Activity} label={t('dashboard.creditConsumption')} value={n(tt?.creditConsumption)} hint={t('common.lastNDays', { n: days })} />
        <StatCard loading={isLoading} icon={Download} label={t('dashboard.downloads')} value={n(tt?.downloads)} hint={t('common.lastNDays', { n: days })} />
        <StatCard loading={isLoading} icon={Sparkles} label={t('dashboard.aiGenerations')} value={n(tt?.aiGenerations)} hint={t('common.lastNDays', { n: days })} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Link href="/approvals" className="rounded-[var(--radius-card)]">
          <StatCard loading={isLoading} icon={ClipboardCheck} tone={tt?.pendingRequests ? 'warning' : 'default'} label={t('dashboard.pendingRequests')} value={n(tt?.pendingRequests)} hint={t('dashboard.openApprovalCenter')} />
        </Link>
        <StatCard loading={isLoading} icon={XCircle} tone={tt?.failedApiRequests ? 'danger' : 'default'} label={t('dashboard.failedApiRequests')} value={n(tt?.failedApiRequests)} hint={t('common.lastNDays', { n: days })} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title={t('dashboard.creditTrend')} description={t('dashboard.creditTrendHint')} />
          <CardBody>{isLoading ? <Skeleton className="h-64 w-full" /> : <AreaChartCard data={data?.creditTrend ?? []} x="date" series={[{ key: 'credits', label: t('common.credits') }]} label={t('dashboard.creditTrend')} />}</CardBody>
        </Card>
        <Card>
          <CardHeader title={t('dashboard.alerts')} description={t('dashboard.alertsHint')} />
          <CardBody className="space-y-2.5">
            {isLoading ? <Skeleton className="h-40 w-full" /> : !data?.alerts.length ? (
              <EmptyState title={t('dashboard.noAlerts')} className="py-6" />
            ) : (
              data.alerts.slice(0, 6).map((a, i) => (
                <Link key={i} href={a.link} className={cn('flex items-start gap-3 rounded-xl border border-line p-3 transition-colors hover:bg-surface-2')}>
                  <AlertTriangle aria-hidden className={cn('mt-0.5 size-4 shrink-0', a.severity === 'error' ? 'text-danger' : 'text-warning')} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium break-words text-fg">{a.title}</span>
                    <span className="block text-xs leading-5 break-words text-muted">{a.detail}</span>
                  </span>
                  <ArrowRight aria-hidden className="rtl-flip mt-0.5 size-4 shrink-0 text-muted" />
                </Link>
              ))
            )}
          </CardBody>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Card>
          <CardHeader title={t('dashboard.usageByType')} description={t('dashboard.creditsByAction')} />
          <CardBody>{isLoading ? <Skeleton className="h-56 w-full" /> : <BarChartCard height={240} data={(data?.usageByType ?? []).map((u) => ({ ...u, name: te('usageType', u.type) }))} x="name" series={[{ key: 'credits', label: t('common.credits') }]} label={t('dashboard.usageByType')} />}</CardBody>
        </Card>
        <Card>
          <CardHeader title={t('dashboard.providerDistribution')} description={t('dashboard.creditsByProvider')} />
          <CardBody>{isLoading ? <Skeleton className="h-56 w-full" /> : <DonutChartCard height={180} data={data?.providerDistribution ?? []} nameKey="name" valueKey="credits" label={t('dashboard.providerDistribution')} />}</CardBody>
        </Card>
        <Card className="lg:col-span-2 xl:col-span-1">
          <CardHeader title={t('dashboard.topDepartments')} description={t('dashboard.creditsByDepartment')} />
          <CardBody>{isLoading ? <Skeleton className="h-56 w-full" /> : <BarChartCard height={240} data={data?.topDepartments ?? []} x="name" series={[{ key: 'credits', label: t('common.credits') }]} label={t('dashboard.topDepartments')} />}</CardBody>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title={t('dashboard.renewals')} description={t('dashboard.renewalsHint')} action={<Link href="/subscriptions" className="text-[13px] font-medium text-accent-strong hover:underline">{t('common.viewAll')}</Link>} />
          <CardBody>
            {isLoading ? <Skeleton className="h-40 w-full" /> : !data?.renewals.length ? <EmptyState title={t('dashboard.noRenewals')} className="py-6" /> : (
              <ul className="divide-y divide-line">
                {data.renewals.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
                    <CalendarClock aria-hidden className="size-4 shrink-0 text-muted" />
                    <div className="min-w-0 flex-1 basis-48">
                      <Link href={`/subscriptions?id=${r.id}`} className="block truncate text-sm font-medium text-fg hover:underline">{r.name}</Link>
                      <p className="truncate text-xs text-muted">{r.provider} · {r.company} · {t('dashboard.seatsUsed', { used: r.seatsAssigned, total: r.seatsTotal })}</p>
                    </div>
                    <div className="text-end">
                      <Badge tone={r.daysLeft < 0 ? 'danger' : r.daysLeft <= 7 ? 'danger' : r.daysLeft <= 30 ? 'warning' : 'neutral'}>{r.daysLeft < 0 ? t('status.EXPIRED') : t('common.daysLeft', { n: r.daysLeft })}</Badge>
                      <p className="mt-0.5 text-xs text-muted">{formatDate(r.expirationDate, locale)} · {r.autoRenew ? t('subscriptions.autoRenewOn') : t('subscriptions.autoRenewOff')}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('dashboard.providerStatus')} description={t('dashboard.providerStatusHint')} action={<Link href="/integrations" className="text-[13px] font-medium text-accent-strong hover:underline">{t('nav.integrations')}</Link>} />
          <CardBody>
            {isLoading ? <Skeleton className="h-40 w-full" /> : !data?.providers.length ? <EmptyState title={t('dashboard.noProviders')} className="py-6" /> : (
              <ul className="divide-y divide-line">
                {data.providers.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg"><span className="truncate">{p.provider}</span>{p.mode === 'MOCK' ? <MockBadge label={t('common.mock')} /> : null}</p>
                      <p className="truncate text-xs text-muted">{p.name}{p.lastVerifiedAt ? ` · ${t('dashboard.verified', { when: formatRelative(p.lastVerifiedAt, locale) })}` : ''}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <StatusBadge status={p.enabled ? p.status : 'DISABLED'} label={p.enabled ? te('connectionStatus', p.status) : t('status.DISABLED')} />
                      {p.manualBalance !== null ? <span className="tabular text-xs text-muted">{t('dashboard.manualBalance', { n: formatNumber(p.manualBalance, locale) })}</span> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title={t('dashboard.topEmployees')} description={t('dashboard.creditsByEmployee')} />
          <CardBody>
            {isLoading ? <Skeleton className="h-40 w-full" /> : !data?.topEmployees.length ? <EmptyState title={t('dashboard.noUsage')} className="py-6" /> : (
              <ol className="space-y-3">
                {data.topEmployees.map((e, i) => {
                  const max = Math.max(...data.topEmployees.map((x) => x.credits), 1);
                  return (
                    <li key={e.id} className="flex items-center gap-3">
                      <span className="tabular w-5 shrink-0 text-xs text-muted">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-3 text-sm"><span className="truncate font-medium text-fg">{e.name}</span><span className="tabular shrink-0 text-muted">{formatNumber(e.credits, locale)}</span></div>
                        <ProgressBar className="mt-1.5 h-1.5" value={e.credits} max={max} label={e.name} />
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('dashboard.budgetUtilisation')} description={t('dashboard.budgetHint')} action={<Link href="/credits?tab=budgets" className="text-[13px] font-medium text-accent-strong hover:underline">{t('common.viewAll')}</Link>} />
          <CardBody>
            {isLoading ? <Skeleton className="h-40 w-full" /> : !data?.budgetUtilisation.length ? <EmptyState title={t('dashboard.noBudgets')} description={t('dashboard.noBudgetsHint')} className="py-6" /> : (
              <ul className="space-y-4">
                {data.budgetUtilisation.map((b) => (
                  <li key={b.id}>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm"><span className="font-medium text-fg">{b.name}</span><span className="tabular text-muted">{formatCurrency(b.spentEstimate, b.currency, locale)} / {formatCurrency(b.amount, b.currency, locale)} <span className="text-xs">({t('common.estimated')})</span></span></div>
                    <ProgressBar className="mt-1.5" value={b.utilisationPct} tone={b.utilisationPct >= 100 ? 'danger' : b.utilisationPct >= 80 ? 'warning' : 'accent'} label={`${b.name} ${b.utilisationPct}%`} />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
      {data?.dataNotice.containsMockData ? <Alert tone="mock" className="mt-6" title={t('demo.mockTitle')}>{t('demo.mockFigures')}</Alert> : null}
    </>
  );
}
