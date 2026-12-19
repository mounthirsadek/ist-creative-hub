'use client';

import { useState } from 'react';
import { Activity, Coins, Download, Sparkles } from 'lucide-react';
import { useI18n } from '@/i18n';
import { errorMessage } from '@/lib/api';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { ErrorState, Skeleton } from '@/components/ui/feedback';
import { useCompanies } from '@/components/layout/company-context';
import { ReportChart, ReportNotes, ReportTable, useReport } from '@/components/report-view';
import type { ReportResult } from '@/lib/types';
import type { ApiError } from '@/lib/api';
import { formatNumber } from '@/lib/format';

function Panel({ title, hint, q, table }: { title: string; hint?: string; q: { data?: ReportResult; error: ApiError | null; refetch: () => unknown }; table?: boolean }) {
  const { t } = useI18n();
  return (
    <Card className="min-w-0">
      <CardHeader title={title} description={hint} />
      {q.error ? <ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /> : !q.data ? <CardBody><Skeleton className="h-56 w-full" /></CardBody> : table ? <ReportTable report={q.data} pageSize={8} /> : <CardBody><ReportChart report={q.data} height={260} /></CardBody>}
    </Card>
  );
}

export default function UsageAnalyticsPage() {
  const { t, locale } = useI18n();
  const { companyId } = useCompanies();
  const [days, setDays] = useState('30');
  const [dataMode, setDataMode] = useState('all');
  const [range] = useState(() => Date.now());
  const params = { from: new Date(range - Number(days) * 86_400_000).toISOString(), to: new Date(range).toISOString(), companyId: companyId ?? undefined, dataMode: dataMode === 'all' ? undefined : dataMode, compare: 'true' };
  const trend = useReport('credit-consumption', params);
  const departments = useReport('department-usage', params);
  const employees = useReport('employee-usage', params);
  const companies = useReport('company-usage', params);
  const ai = useReport('ai-generation', params);
  const performance = useReport('provider-performance', params);
  const s = departments.data?.summary;
  const delta = (k: string) => {
    const d = departments.data?.comparison?.deltaPct[k];
    return d === null || d === undefined ? t('reports.noPrevious') : `${d > 0 ? '+' : ''}${formatNumber(d, locale, { maximumFractionDigits: 1 })}% ${t('reports.vsPrevious')}`;
  };
  const num = (k: string) => (s && typeof s[k] === 'number' ? formatNumber(s[k] as number, locale) : '—');
  const notes = [...new Set([...(trend.data?.notes ?? []), ...(departments.data?.notes ?? [])])];

  return (
    <>
      <PageHeader title={t('nav.usageAnalytics')} description={t('analytics.usageSubtitle')} actions={
        <>
          <Select aria-label={t('common.period')} className="w-44" value={days} onChange={(e) => setDays(e.target.value)} options={['7', '30', '90', '365'].map((d) => ({ value: d, label: t('common.lastNDays', { n: d }) }))} />
          <Select aria-label={t('reports.dataMode')} className="w-48" value={dataMode} onChange={(e) => setDataMode(e.target.value)} options={['all', 'real', 'mock'].map((m) => ({ value: m, label: t(`reports.dataModes.${m}`) }))} />
        </>
      } />
      <div className="mb-4"><ReportNotes notes={notes} /></div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="usage-stats">
        <StatCard loading={!s} icon={Coins} tone="accent" label={t('dashboard.creditConsumption')} value={num('credits')} hint={s ? delta('credits') : undefined} />
        <StatCard loading={!s} icon={Download} label={t('dashboard.downloads')} value={num('downloads')} hint={s ? delta('downloads') : undefined} />
        <StatCard loading={!s} icon={Sparkles} label={t('dashboard.aiGenerations')} value={num('aiGenerations')} hint={s ? delta('aiGenerations') : undefined} />
        <StatCard loading={!s} icon={Activity} label={t('analytics.enhancements')} value={num('enhancements')} hint={s ? delta('enhancements') : undefined} />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title={t('analytics.creditsOverTime')} hint={t('analytics.creditsOverTimeHint')} q={trend} />
        <Panel title={t('dashboard.topDepartments')} hint={t('dashboard.creditsByDepartment')} q={departments} />
        <Panel title={t('analytics.companyShare')} hint={t('analytics.companyShareHint')} q={companies} />
        <Panel title={t('analytics.aiByModel')} hint={t('analytics.aiByModelHint')} q={ai} />
        <Panel title={t('analytics.providerPerformance')} q={performance} table />
        <Panel title={t('dashboard.topEmployees')} hint={t('dashboard.creditsByEmployee')} q={employees} table />
      </div>
    </>
  );
}
