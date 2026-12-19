'use client';

import { useState } from 'react';
import { Banknote, CalendarRange, PiggyBank, TrendingDown } from 'lucide-react';
import { useI18n } from '@/i18n';
import { errorMessage } from '@/lib/api';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Alert, EmptyState, ErrorState, ProgressBar, Skeleton } from '@/components/ui/feedback';
import { BarChartCard } from '@/components/ui/charts';
import { useCompanies, usePublicSettings } from '@/components/layout/company-context';
import { ReportNotes, useReport } from '@/components/report-view';
import { convertCurrency, formatCurrency, formatNumber, formatPercent } from '@/lib/format';
import { cn } from '@/lib/cn';

const DISPLAY = ['AED', 'USD', 'EUR'];

export default function FinancialAnalyticsPage() {
  const { t, locale } = useI18n();
  const { companyId } = useCompanies();
  const settings = usePublicSettings();
  const base = settings.data?.currencies.base ?? 'AED';
  const rates = settings.data?.currencies.rates;
  const [currency, setCurrency] = useState('AED');
  const params = { companyId: companyId ?? undefined };
  const subs = useReport('subscription-cost', params);
  const annual = useReport('annual-expenditure', params);
  const budget = useReport('monthly-budget', params);
  const unused = useReport('unused-subscriptions', params);
  const error = subs.error ?? annual.error ?? budget.error ?? unused.error;

  /** Report amounts are expressed in the organisation's base currency; convert for display only. */
  const conv = (v: unknown, from = base) => (typeof v === 'number' ? convertCurrency(v, from, currency, rates) : null);
  const money = (v: unknown, from = base) => { const c = conv(v, from); return c === null ? '—' : formatCurrency(c, currency, locale); };
  const missingRate = !!rates && (!rates[currency] || !rates[base]);
  const s = subs.data?.summary;
  const a = annual.data?.summary;
  const annualRows = (annual.data?.rows ?? []).map((r) => ({ month: r.month, subscriptions: conv(r.subscriptions) ?? 0, usage: conv(r.usage) ?? 0 }));
  const subRows = (subs.data?.rows ?? []).map((r) => ({ name: r.name, monthly: conv(r.monthlyCostBase) ?? 0 }));
  const notes = [...new Set([...(subs.data?.notes ?? []), ...(annual.data?.notes ?? []), ...(budget.data?.notes ?? [])])];

  return (
    <>
      <PageHeader title={t('nav.financialAnalytics')} description={t('analytics.financialSubtitle')} actions={
        <div role="radiogroup" aria-label={t('analytics.displayCurrency')} className="inline-flex rounded-lg border border-line-strong bg-surface p-0.5" data-testid="currency-switch">
          {DISPLAY.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={currency === c} onClick={() => setCurrency(c)} data-testid={`currency-${c}`} className={cn('h-9 min-w-14 rounded-md px-3 text-sm font-medium transition-colors', currency === c ? 'bg-primary text-primary-fg' : 'text-fg hover:bg-surface-2')}>{c}</button>
          ))}
        </div>
      } />
      {error ? <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(error)} onRetry={() => { void subs.refetch(); void annual.refetch(); void budget.refetch(); void unused.refetch(); }} retryLabel={t('common.retry')} /></Card> : (
        <>
          <div className="mb-4 space-y-2">
            <Alert tone="info">{currency === base ? t('analytics.baseCurrencyNote', { currency: base }) : t('analytics.convertedNote', { base, currency, rate: rates?.[currency] && rates?.[base] ? formatNumber(rates[currency] / rates[base], locale, { maximumFractionDigits: 4 }) : '—' })}</Alert>
            {missingRate ? <Alert tone="warning">{t('analytics.missingRate', { currency })}</Alert> : null}
            <ReportNotes notes={notes} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="financial-stats">
            <StatCard loading={!s} icon={Banknote} tone="accent" label={t('dashboard.monthlyCost')} value={<span data-testid="monthly-cost">{money(s?.monthlyCostBase)}</span>} hint={t('analytics.subscriptionsN', { n: s?.subscriptions ?? 0 })} />
            <StatCard loading={!s} icon={CalendarRange} label={t('analytics.annualCost')} value={money(s?.annualCostBase)} hint={t('analytics.annualised')} />
            <StatCard loading={!a} icon={PiggyBank} label={t('analytics.yearToDate', { year: a?.year ?? '' })} value={money(a?.total)} hint={t('analytics.ytdHint')} />
            <StatCard loading={!s} icon={TrendingDown} tone="warning" label={t('subscriptions.estimatedWaste')} value={money(s?.estimatedMonthlyWasteBase)} hint={<><Badge tone="warning">{t('common.estimated')}</Badge> {t('subscriptions.wasteHint')}</>} />
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card className="min-w-0"><CardHeader title={t('analytics.annualExpenditure')} description={t('analytics.annualExpenditureHint', { currency })} /><CardBody>{!annual.data ? <Skeleton className="h-64 w-full" /> : <BarChartCard data={annualRows} x="month" stacked series={[{ key: 'subscriptions', label: t('nav.subscriptions') }, { key: 'usage', label: t('analytics.estimatedUsage') }]} label={t('analytics.annualExpenditure')} unit={currency} />}</CardBody></Card>
            <Card className="min-w-0"><CardHeader title={t('analytics.costBySubscription')} description={t('analytics.monthlyIn', { currency })} /><CardBody>{!subs.data ? <Skeleton className="h-64 w-full" /> : <BarChartCard data={subRows} x="name" series={[{ key: 'monthly', label: t('subscriptions.monthlyCost') }]} label={t('analytics.costBySubscription')} unit={currency} />}</CardBody></Card>
            <Card className="min-w-0">
              <CardHeader title={t('dashboard.budgetUtilisation')} description={t('dashboard.budgetHint')} />
              <CardBody>
                {!budget.data ? <Skeleton className="h-40 w-full" /> : budget.data.rows.length === 0 ? <EmptyState title={t('dashboard.noBudgets')} description={t('dashboard.noBudgetsHint')} className="py-8" /> : (
                  <ul className="space-y-4">
                    {budget.data.rows.map((r, i) => {
                      const cur = typeof r.currency === 'string' ? r.currency : base;
                      const pct = typeof r.utilisation === 'number' ? r.utilisation : 0;
                      return (
                        <li key={i}>
                          <div className="flex flex-wrap justify-between gap-2 text-sm"><span className="font-medium text-fg">{String(r.name)} <span className="font-normal text-muted">· {String(r.period)}</span></span><span className="tabular text-fg">{money(r.spent, cur)} / {money(r.budget, cur)} · {formatPercent(pct, locale)}</span></div>
                          <ProgressBar className="mt-1.5" value={pct} label={String(r.name)} tone={pct >= 100 ? 'danger' : pct >= 80 ? 'warning' : 'accent'} />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardBody>
            </Card>
            <Card className="min-w-0">
              <CardHeader title={t('analytics.unusedSubscriptions')} description={t('analytics.unusedHint')} />
              {!unused.data ? <CardBody><Skeleton className="h-40 w-full" /></CardBody> : unused.data.rows.length === 0 ? <EmptyState title={t('analytics.noUnused')} className="py-8" /> : (
                <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={t('analytics.unusedSubscriptions')}>
                  <table className="w-full min-w-max text-sm" data-testid="unused-table">
                    <thead><tr className="border-y border-line bg-surface-2/60 text-xs text-muted uppercase">
                      <th scope="col" className="h-10 px-4 text-start font-semibold">{t('common.name')}</th><th scope="col" className="px-4 text-end font-semibold">{t('subscriptions.unassigned')}</th><th scope="col" className="px-4 text-end font-semibold">{t('subscriptions.idle60')}</th><th scope="col" className="px-4 text-end font-semibold">{t('subscriptions.estimatedWaste')}</th>
                    </tr></thead>
                    <tbody>
                      {unused.data.rows.map((r, i) => (
                        <tr key={i} className="border-b border-line last:border-0"><th scope="row" className="max-w-64 truncate px-4 py-2.5 text-start font-medium text-fg">{String(r.name)}</th><td className="tabular px-4 py-2.5 text-end">{String(r.unassigned ?? '—')}</td><td className="tabular px-4 py-2.5 text-end">{String(r.idle60d ?? '—')}</td><td className="tabular px-4 py-2.5 text-end">{money(r.wasteBase)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
