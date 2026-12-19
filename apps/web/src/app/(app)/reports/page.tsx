'use client';

import { useState } from 'react';
import { CalendarClock, Download, Plus, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useApiQuery, useInvalidate } from '@/lib/query';
import type { ReportMeta, ReportSchedule } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { AutoForm } from '@/components/ui/auto-form';
import { Field, Input, Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/toggle';
import { Tabs, TabPanel } from '@/components/ui/tabs';
import { Alert, EmptyState, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { toast } from '@/components/ui/toast';
import { useCompanies } from '@/components/layout/company-context';
import { saveBlob, useDepartments, useProviders } from '@/components/shared';
import { formatReportCell, ReportChart, ReportNotes, ReportTable, useReport } from '@/components/report-view';
import { req } from '@/lib/zod';
import { formatDateTime, humanize, toDateInput } from '@/lib/format';
import { cn } from '@/lib/cn';

const scheduleSchema = z.object({
  name: req(120).refine((v) => v.length >= 2, 'validation.tooShort'), reportKey: req(), format: req(), frequency: req(), enabled: z.boolean(),
  recipients: z.string().trim().min(1, 'validation.required').transform((v) => v.split(/[\s,;]+/).filter(Boolean)).refine((list) => list.length >= 1 && list.length <= 20 && list.every((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)), 'validation.emailList'),
});

export default function ReportsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [tab, setTab] = useState('reports');
  return (
    <>
      <PageHeader title={t('nav.reports')} description={t('reports.subtitle')} />
      <Tabs label={t('nav.reports')} value={tab} onValueChange={setTab} tabs={[{ value: 'reports', label: t('reports.reportsTab') }, { value: 'schedules', label: t('reports.schedulesTab'), hidden: !can('reports.export') }]}>
        <TabPanel value="reports"><Explorer /></TabPanel>
        {can('reports.export') ? <TabPanel value="schedules"><Schedules /></TabPanel> : null}
      </Tabs>
    </>
  );
}

function Explorer() {
  const { t, tl, locale } = useI18n();
  const { can } = useAuth();
  const catalogue = useApiQuery<ReportMeta[]>('/reports');
  const { companies, companyId } = useCompanies();
  const providers = useProviders();
  const [key, setKey] = useState('employee-usage');
  const [from, setFrom] = useState(() => toDateInput(new Date(Date.now() - 30 * 86_400_000)));
  const [to, setTo] = useState(() => toDateInput(new Date()));
  const [company, setCompany] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [providerKey, setProviderKey] = useState('');
  const [dataMode, setDataMode] = useState('all');
  const [compare, setCompare] = useState(false);
  const effectiveCompany = company || companyId || '';
  const departments = useDepartments(effectiveCompany || undefined);
  const meta = catalogue.data?.find((r) => r.key === key);
  const allowed = !meta?.financial || can('reports.financial');
  const params = {
    from: from ? new Date(`${from}T00:00:00.000Z`).toISOString() : undefined, to: to ? new Date(`${to}T23:59:59.999Z`).toISOString() : undefined, companyId: effectiveCompany || undefined, departmentId: departmentId || undefined,
    providerKey: providerKey || undefined, dataMode: dataMode === 'all' ? undefined : dataMode, compare: compare ? 'true' : undefined,
  };
  const report = useReport(key, params, allowed && !!catalogue.data);
  const exporting = useApiMutation(async (format: 'csv' | 'xlsx' | 'pdf') => {
    const { blob, fileName } = await api.download(`/reports/${key}`, { ...params, format });
    saveBlob(blob, fileName ?? `${key}.${format}`);
    return format;
  }, { onSuccess: (f) => toast.success(t('reports.exported', { format: f.toUpperCase() })) });
  const r = report.data;

  return (
    <div className="grid gap-6 xl:grid-cols-[17rem_minmax(0,1fr)]">
      <Card className="self-start">
        <CardHeader title={t('reports.catalogue')} />
        <CardBody className="px-2 pb-2">
          {catalogue.error ? <ErrorState title={t('common.loadFailed')} message={errorMessage(catalogue.error)} onRetry={() => void catalogue.refetch()} retryLabel={t('common.retry')} /> : !catalogue.data ? <SkeletonRows className="px-3 pb-3" /> : (
            <ul className="space-y-0.5" data-testid="report-catalogue">
              {catalogue.data.map((m) => {
                const locked = m.financial && !can('reports.financial');
                return (
                  <li key={m.key}>
                    <button type="button" disabled={locked} aria-current={m.key === key ? 'true' : undefined} onClick={() => setKey(m.key)} data-testid={`report-${m.key}`}
                      className={cn('flex min-h-9 w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-start text-sm transition-colors disabled:opacity-50', m.key === key ? 'bg-accent-soft font-semibold text-accent-strong' : 'text-fg hover:bg-surface-2')}>
                      <span className="min-w-0 truncate">{t(`reports.titles.${m.key}`, undefined, m.title)}</span>
                      {m.financial ? <Badge tone={locked ? 'neutral' : 'info'}>{t('reports.financial')}</Badge> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      <div className="min-w-0 space-y-4">
        <Card className="p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field id="rep-from" label={t('reports.from')}><Input id="rep-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field id="rep-to" label={t('reports.to')}><Input id="rep-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
            {companies.length > 1 ? <Field id="rep-company" label={t('common.company')}><Select id="rep-company" value={effectiveCompany} onChange={(e) => { setCompany(e.target.value); setDepartmentId(''); }} placeholder={t('topbar.allCompanies')} options={companies.map((c) => ({ value: c.id, label: c.name }))} /></Field> : null}
            <Field id="rep-dept" label={t('common.department')}><Select id="rep-dept" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} placeholder={t('common.all')} options={departments.options} /></Field>
            <Field id="rep-provider" label={t('common.provider')}><Select id="rep-provider" value={providerKey} onChange={(e) => setProviderKey(e.target.value)} placeholder={t('common.allProviders')} options={(providers.data ?? []).map((p) => ({ value: p.key, label: p.name }))} /></Field>
            <Field id="rep-mode" label={t('reports.dataMode')}><Select id="rep-mode" value={dataMode} onChange={(e) => setDataMode(e.target.value)} options={['all', 'real', 'mock'].map((m) => ({ value: m, label: t(`reports.dataModes.${m}`) }))} /></Field>
            <div className="flex items-end gap-2 pb-2"><Switch id="rep-compare" checked={compare} onCheckedChange={setCompare} /><label htmlFor="rep-compare" className="text-sm text-fg">{t('reports.compare')}</label></div>
          </div>
        </Card>

        {!allowed ? <Card><EmptyState title={t('reports.financialLocked')} description={t('reports.financialLockedHint')} /></Card> : report.error ? (
          <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(report.error)} onRetry={() => void report.refetch()} retryLabel={t('common.retry')} /></Card>
        ) : !r ? <Card><CardBody className="pt-5"><SkeletonRows /></CardBody></Card> : (
          <div className={cn('space-y-4', report.isFetching && report.isPlaceholderData && 'opacity-60')} aria-busy={report.isFetching} data-testid="report-result">
            <ReportNotes notes={r.notes} />
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="report-summary">
              {Object.entries(r.summary).map(([k, v]) => {
                const delta = r.comparison?.deltaPct[k];
                return (
                  <Card key={k} className="p-4">
                    <dt className="text-[13px] text-muted">{t(`reports.summary.${k}`, undefined, humanize(k))}</dt>
                    <dd className="tabular mt-0.5 text-xl font-semibold text-fg">{k === 'year' ? String(v) : formatReportCell(v, /cost|base|usage|total|subscriptions$/i.test(k) && typeof v === 'number' && !Number.isInteger(v) ? 'money' : /rate$/i.test(k) ? 'percent' : undefined, locale)}</dd>
                    {r.comparison ? <dd className="mt-0.5 text-xs text-muted">{delta === null || delta === undefined ? t('reports.noPrevious') : <span dir="ltr">{delta > 0 ? '+' : ''}{formatReportCell(delta, 'percent', locale)}</span>} <span>{t('reports.vsPrevious')}</span></dd> : null}
                  </Card>
                );
              })}
            </dl>
            {r.chart ? <Card><CardHeader title={t(`reports.titles.${r.key}`, undefined, r.title)} description={`${r.period.from} → ${r.period.to}`} /><CardBody><ReportChart report={r} /></CardBody></Card> : null}
            <Card>
              <CardHeader title={t('reports.data')} description={t('reports.generatedAt', { time: formatDateTime(r.generatedAt, locale), n: r.rows.length })}
                action={can('reports.export') ? (
                  <>
                    {(['csv', 'xlsx', 'pdf'] as const).map((f) => (
                      <Button key={f} variant="outline" size="sm" loading={exporting.isPending && exporting.variables === f} disabled={exporting.isPending} onClick={() => exporting.mutate(f)} data-testid={`export-${f}`}><Download aria-hidden className="size-3.5" />{f.toUpperCase()}</Button>
                    ))}
                  </>
                ) : <span className="text-xs text-muted">{t('reports.exportNotAllowed')}</span>}
              />
              <ReportTable key={`${r.key}:${r.generatedAt}`} report={r} />
            </Card>
            <p className="sr-only" aria-live="polite">{tl(r.title)}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function Schedules() {
  const { t, te, locale } = useI18n();
  const { user } = useAuth();
  const q = useApiQuery<ReportSchedule[]>('/reports/schedules');
  const catalogue = useApiQuery<ReportMeta[]>('/reports');
  const invalidate = useInvalidate();
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<ReportSchedule | null>(null);
  const remove = useApiMutation((id: string) => api.delete(`/reports/schedules/${id}`), { invalidate: ['/reports/schedules'], successMessage: t('reports.scheduleDeleted'), onSuccess: () => setDeleting(null) });
  const title = (k: string) => t(`reports.titles.${k}`, undefined, catalogue.data?.find((r) => r.key === k)?.title ?? k);
  if (q.error) return <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /></Card>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="max-w-2xl text-sm leading-6 text-muted">{t('reports.schedulesHint')}</p><Button onClick={() => setAdding(true)} data-testid="schedule-add"><Plus aria-hidden className="size-4" />{t('reports.addSchedule')}</Button></div>
      {!q.data ? <Card><CardBody className="pt-5"><SkeletonRows rows={3} /></CardBody></Card> : q.data.length === 0 ? <Card><EmptyState icon={CalendarClock} title={t('reports.noSchedules')} description={t('reports.noSchedulesHint')} /></Card> : (
        <ul className="space-y-3" data-testid="schedule-list">
          {q.data.map((s) => (
            <li key={s.id}>
              <Card className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="text-sm font-semibold text-fg">{s.name}</p>
                  <p className="mt-0.5 text-[13px] text-muted">{title(s.reportKey)} · {te('frequency', s.frequency)} · {s.format.toUpperCase()}</p>
                  <p className="mt-0.5 text-xs break-all text-muted" dir="ltr">{s.recipients.join(', ')}</p>
                </div>
                <div className="text-xs text-muted"><p>{t('reports.nextRun')}: {formatDateTime(s.nextRunAt, locale)}</p><p>{t('reports.lastRun')}: {formatDateTime(s.lastRunAt, locale)}</p></div>
                <StatusBadge status={s.enabled ? 'ENABLED' : 'DISABLED'} label={te('status', s.enabled ? 'ENABLED' : 'DISABLED')} />
                <Button variant="ghost" size="icon" aria-label={t('common.delete')} onClick={() => setDeleting(s)}><Trash2 aria-hidden className="size-4" /></Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={adding} onOpenChange={setAdding} title={t('reports.addSchedule')} description={t('reports.scheduleFormHint')} size="lg" testId="schedule-dialog">
        {adding ? <AutoForm schema={scheduleSchema} defaultValues={{ name: '', reportKey: 'employee-usage', format: 'pdf', frequency: 'MONTHLY', enabled: true, recipients: user?.email ?? '' }} onCancel={() => setAdding(false)}
          header={<Alert tone="info">{t('reports.scheduleEmailNote')}</Alert>}
          fields={[
            { name: 'name', label: t('common.name'), required: true, span: 2 },
            { name: 'reportKey', label: t('reports.report'), required: true, type: 'select', options: (catalogue.data ?? []).map((r) => ({ value: r.key, label: title(r.key) })) },
            { name: 'frequency', label: t('reports.frequency'), required: true, type: 'select', options: ['DAILY', 'WEEKLY', 'MONTHLY'].map((f) => ({ value: f, label: te('frequency', f) })) },
            { name: 'format', label: t('reports.format'), required: true, type: 'select', options: ['csv', 'xlsx', 'pdf'].map((f) => ({ value: f, label: f.toUpperCase() })) },
            { name: 'enabled', label: t('approvals.enabled'), type: 'switch' },
            { name: 'recipients', label: t('reports.recipients'), required: true, type: 'textarea', span: 2, hint: t('reports.recipientsHint') },
          ]}
          onSubmit={async (v) => { await api.post('/reports/schedules', v); invalidate('/reports/schedules'); setAdding(false); }} /> : null}
      </Dialog>
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null); }} title={t('reports.deleteScheduleTitle', { name: deleting?.name ?? '' })} destructive confirmLabel={t('common.delete')} loading={remove.isPending} onConfirm={() => { if (deleting) remove.mutate(deleting.id); }} />
    </div>
  );
}
