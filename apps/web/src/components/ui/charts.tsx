'use client';

import type { ReactNode } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useI18n } from '@/i18n';
import { formatCompact, formatNumber } from '@/lib/format';
import { EmptyState } from './feedback';
import { BarChart3 } from 'lucide-react';

/** Categorical palette — fixed order, validated for CVD separation and contrast on both chart surfaces (see globals.css). */
export const CHART_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)'];

export interface Series { key: string; label: string }
type Datum = Record<string, unknown>;

interface TooltipPayload { name?: string | number; value?: number | string; color?: string; dataKey?: string | number; payload?: Datum }

function ChartTooltip({ active, payload, label, unit }: { active?: boolean; payload?: TooltipPayload[]; label?: string | number; unit?: string }) {
  const { locale } = useI18n();
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-pop" dir="auto">
      {label !== undefined && label !== '' ? <p className="mb-1 font-semibold text-fg">{label}</p> : null}
      <ul className="space-y-0.5">
        {payload.map((p, i) => (
          <li key={i} className="flex items-center gap-2 text-fg">
            <span aria-hidden className="size-2 rounded-sm" style={{ background: p.color }} />
            <span className="text-muted">{p.name}</span>
            <span className="tabular ms-auto ps-3 font-medium">{typeof p.value === 'number' ? formatNumber(p.value, locale) : p.value}{unit ? ` ${unit}` : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Frame({ height, empty, label, children }: { height: number; empty: boolean; label: string; children: ReactNode }) {
  const { t } = useI18n();
  if (empty) return <EmptyState icon={BarChart3} title={t('charts.noData')} description={t('charts.noDataHint')} className="py-8" />;
  return (
    // Charts keep a left-to-right plot area in both languages; labels and legends follow the text direction.
    <div dir="ltr" role="img" aria-label={label} style={{ height }} className="w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}

const axis = { tickLine: false, axisLine: false, tickMargin: 8 } as const;
const truncate = (v: unknown) => {
  const s = String(v ?? '');
  return s.length > 14 ? `${s.slice(0, 13)}…` : s;
};

export interface CartesianProps { data: Datum[]; x: string; series: Series[]; height?: number; label: string; unit?: string; stacked?: boolean }

export function BarChartCard({ data, x, series, height = 280, label, unit, stacked }: CartesianProps) {
  const { locale } = useI18n();
  return (
    <Frame height={height} empty={!data.length} label={label}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="28%" barGap={2}>
        <CartesianGrid vertical={false} strokeDasharray="0" />
        <XAxis dataKey={x} {...axis} tickFormatter={truncate} interval="preserveStartEnd" />
        <YAxis {...axis} width={44} tickFormatter={(v: number) => formatCompact(v, locale)} allowDecimals={false} />
        <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<ChartTooltip unit={unit} />} />
        {series.length > 1 ? <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: 'var(--text-muted)' }} /> : null}
        {series.map((s, i) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} fill={CHART_COLORS[i % CHART_COLORS.length]} radius={stacked ? 0 : [4, 4, 0, 0]} maxBarSize={36} stackId={stacked ? 'a' : undefined} stroke="var(--surface)" strokeWidth={stacked ? 2 : 0} isAnimationActive={false} />
        ))}
      </BarChart>
    </Frame>
  );
}

export function LineChartCard({ data, x, series, height = 280, label, unit }: CartesianProps) {
  const { locale } = useI18n();
  return (
    <Frame height={height} empty={!data.length} label={label}>
      <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey={x} {...axis} tickFormatter={truncate} minTickGap={24} />
        <YAxis {...axis} width={44} tickFormatter={(v: number) => formatCompact(v, locale)} allowDecimals={false} />
        <Tooltip cursor={{ stroke: 'var(--border-strong)', strokeWidth: 1 }} content={<ChartTooltip unit={unit} />} />
        {series.length > 1 ? <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} /> : null}
        {series.map((s, i) => (
          <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={CHART_COLORS[i % CHART_COLORS.length]} strokeWidth={2} dot={data.length <= 31 ? { r: 3, strokeWidth: 2, stroke: 'var(--surface)', fill: CHART_COLORS[i % CHART_COLORS.length] } : false} activeDot={{ r: 5 }} isAnimationActive={false} />
        ))}
      </LineChart>
    </Frame>
  );
}

export function AreaChartCard({ data, x, series, height = 260, label, unit }: CartesianProps) {
  const { locale } = useI18n();
  return (
    <Frame height={height} empty={!data.length} label={label}>
      <AreaChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id="ich-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.28} />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} />
        <XAxis dataKey={x} {...axis} minTickGap={28} tickFormatter={(v: string) => String(v).slice(5)} />
        <YAxis {...axis} width={44} tickFormatter={(v: number) => formatCompact(v, locale)} allowDecimals={false} />
        <Tooltip cursor={{ stroke: 'var(--border-strong)', strokeWidth: 1 }} content={<ChartTooltip unit={unit} />} />
        {series.slice(0, 1).map((s) => (
          <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke="var(--chart-1)" strokeWidth={2} fill="url(#ich-area)" isAnimationActive={false} dot={data.length <= 2 ? { r: 3, fill: 'var(--chart-1)' } : false} />
        ))}
      </AreaChart>
    </Frame>
  );
}

export function DonutChartCard({ data, nameKey, valueKey, height = 260, label, unit }: { data: Datum[]; nameKey: string; valueKey: string; height?: number; label: string; unit?: string }) {
  const { locale } = useI18n();
  const rows = data.filter((d) => Number(d[valueKey]) > 0);
  // Identity is never colour-alone: every slice is listed with its name and value next to the ring.
  const top = rows.slice(0, 5);
  const rest = rows.slice(5);
  const folded: Datum[] = rest.length ? [...top, { [nameKey]: '…', [valueKey]: rest.reduce((a, d) => a + Number(d[valueKey]), 0) }] : top;
  const total = folded.reduce((a, d) => a + Number(d[valueKey]), 0);
  const { t } = useI18n();
  if (!folded.length) return <EmptyState icon={BarChart3} title={t('charts.noData')} description={t('charts.noDataHint')} className="py-8" />;
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
      <div dir="ltr" role="img" aria-label={label} style={{ height, width: height }} className="mx-auto shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip content={<ChartTooltip unit={unit} />} />
            <Pie data={folded} dataKey={valueKey} nameKey={nameKey} innerRadius="62%" outerRadius="92%" paddingAngle={folded.length > 1 ? 2 : 0} stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}>
              {folded.map((_, i) => (
                <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="min-w-40 flex-1 space-y-2 text-sm">
        {folded.map((d, i) => (
          <li key={i} className="flex items-center gap-2.5">
            <span aria-hidden className="size-2.5 shrink-0 rounded-sm" style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
            <span className="min-w-0 flex-1 truncate text-fg">{String(d[nameKey])}</span>
            <span className="tabular text-muted">{formatNumber(Number(d[valueKey]), locale)}{total > 0 ? ` · ${Math.round((Number(d[valueKey]) / total) * 100)}%` : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
