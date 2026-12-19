'use client';

import { useState } from 'react';
import { useI18n } from '@/i18n';
import { useApiQuery } from '@/lib/query';
import type { QueryParams } from '@/lib/api';
import type { ReportResult } from '@/lib/types';
import { Alert } from '@/components/ui/feedback';
import { Pagination } from '@/components/ui/pagination';
import { BarChartCard, DonutChartCard, LineChartCard } from '@/components/ui/charts';
import { formatDate, formatNumber, formatPercent, humanize, type AppLocale } from '@/lib/format';

export function useReport(key: string | null, params?: QueryParams, enabled = true) {
  return useApiQuery<ReportResult>(key && enabled ? `/reports/${key}` : null, params, { staleTime: 30_000, placeholderData: (prev) => prev });
}

export function formatReportCell(value: unknown, type: string | undefined, locale: AppLocale): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'number') {
    if (type === 'money') return formatNumber(value, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (type === 'percent') return formatPercent(value, locale);
    return formatNumber(value, locale);
  }
  if (type === 'date' && typeof value === 'string') return formatDate(value, locale);
  if (typeof value === 'boolean') return value ? '✓' : '—';
  return String(value);
}

/** Report notes from the API. Demonstration / estimate notices are never dropped. */
export function ReportNotes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <div className="space-y-2" data-testid="report-notes">
      {notes.map((n) => <Alert key={n} tone={/DEMONSTRATION|MOCK/i.test(n) ? 'mock' : 'info'}>{n}</Alert>)}
    </div>
  );
}

export function ReportChart({ report, height }: { report: ReportResult; height?: number }) {
  const { tl } = useI18n();
  const chart = report.chart;
  if (!chart) return null;
  const labelOf = (k: string) => tl(report.columns.find((c) => c.key === k)?.label ?? humanize(k));
  const series = chart.series.map((k) => ({ key: k, label: labelOf(k) }));
  const label = tl(report.title);
  if (chart.type === 'pie') return <DonutChartCard data={report.rows} nameKey={chart.x} valueKey={chart.series[0]} label={label} height={height ?? 220} />;
  if (chart.type === 'line') return <LineChartCard data={report.rows} x={chart.x} series={series} label={label} height={height} />;
  return <BarChartCard data={report.rows.slice(0, 20)} x={chart.x} series={series} label={label} height={height} />;
}

export function ReportTable({ report, pageSize = 25 }: { report: ReportResult; pageSize?: number }) {
  const { t, tl, locale } = useI18n();
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(report.rows.length / pageSize));
  const current = Math.min(page, totalPages);
  const rows = report.rows.slice((current - 1) * pageSize, current * pageSize);
  const numeric = (type?: string) => type === 'number' || type === 'money' || type === 'percent';
  if (!report.rows.length) return <p className="px-5 py-8 text-center text-sm text-muted" data-testid="report-empty">{t('reports.noRows')}</p>;
  return (
    <>
      <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={tl(report.title)}>
        <table className="w-full min-w-max text-sm" data-testid="report-table">
          <caption className="sr-only">{tl(report.title)}</caption>
          <thead>
            <tr className="border-y border-line bg-surface-2/60 text-xs text-muted uppercase">
              {report.columns.map((c) => <th key={c.key} scope="col" className={`h-10 px-4 font-semibold whitespace-nowrap ${numeric(c.type) ? 'text-end' : 'text-start'}`}>{tl(c.label)}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-line last:border-0">
                {report.columns.map((c) => <td key={c.key} className={`max-w-72 truncate px-4 py-2.5 text-fg ${numeric(c.type) ? 'tabular text-end' : ''}`}>{formatReportCell(r[c.key], c.type, locale)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {totalPages > 1 ? <div className="border-t border-line px-4 py-3"><Pagination page={current} totalPages={totalPages} total={report.rows.length} pageSize={pageSize} onPageChange={setPage} /></div> : null}
    </>
  );
}
