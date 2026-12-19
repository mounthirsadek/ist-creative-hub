'use client';

import { useState } from 'react';
import { useI18n } from '@/i18n';
import { usePagedQuery } from '@/lib/query';
import { useTableState } from '@/lib/hooks';
import type { AuditLog } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { DataTable, SearchInput, type Column } from '@/components/ui/data-table';
import { Drawer } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useCompanies } from '@/components/layout/company-context';
import { DefList } from '@/components/shared';
import { formatDateTime } from '@/lib/format';

export default function AuditLogsPage() {
  const { t, te, locale } = useI18n();
  const table = useTableState({ pageSize: 25 });
  const { companyId, companyName } = useCompanies();
  const [action, setAction] = useState('');
  const [targetType, setTargetType] = useState('');
  const [result, setResult] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [open, setOpen] = useState<AuditLog | null>(null);
  const reset = () => { setAction(''); setTargetType(''); setResult(''); setFrom(''); setTo(''); table.setQ(''); };
  const query = usePagedQuery<AuditLog>('/audit-logs', {
    ...table.params, companyId: companyId ?? undefined, action: action.trim() || undefined, targetType: targetType.trim() || undefined, result: result || undefined,
    from: from ? new Date(`${from}T00:00:00.000Z`).toISOString() : undefined, to: to ? new Date(`${to}T23:59:59.999Z`).toISOString() : undefined,
  });
  const columns: Column<AuditLog>[] = [
    { key: 'time', header: t('audit.time'), sortField: 'createdAt', cell: (l) => <span className="tabular whitespace-nowrap">{formatDateTime(l.createdAt, locale)}</span> },
    { key: 'action', header: t('audit.action'), primary: true, cell: (l) => <span className="font-mono text-[13px]" dir="ltr">{l.action}</span> },
    { key: 'actor', header: t('audit.actor'), cell: (l) => <span dir="ltr">{l.actorEmail ?? t('approvals.system')}</span> },
    { key: 'target', header: t('audit.target'), cell: (l) => (l.targetType ? <Badge>{l.targetType}</Badge> : '—') },
    { key: 'result', header: t('audit.result'), cell: (l) => <StatusBadge status={l.result} label={te('status', l.result)} /> },
    { key: 'ip', header: t('audit.ip'), cell: (l) => <span className="tabular" dir="ltr">{l.ip ?? '—'}</span>, hideOnMobile: true },
  ];
  return (
    <>
      <PageHeader title={t('nav.auditLogs')} description={t('audit.subtitle')} />
      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field id="audit-action" label={t('audit.action')}><Input id="audit-action" value={action} maxLength={80} placeholder="auth.login" onChange={(e) => { setAction(e.target.value); table.resetPage(); }} dir="ltr" /></Field>
          <Field id="audit-target" label={t('audit.targetType')}><Input id="audit-target" value={targetType} maxLength={60} placeholder="User" onChange={(e) => { setTargetType(e.target.value); table.resetPage(); }} dir="ltr" /></Field>
          <Field id="audit-result" label={t('audit.result')}><Select id="audit-result" value={result} onChange={(e) => { setResult(e.target.value); table.resetPage(); }} placeholder={t('common.all')} options={['SUCCESS', 'FAILURE', 'DENIED'].map((r) => ({ value: r, label: te('status', r) }))} data-testid="audit-result" /></Field>
          <Field id="audit-from" label={t('reports.from')}><Input id="audit-from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); table.resetPage(); }} /></Field>
          <Field id="audit-to" label={t('reports.to')}><Input id="audit-to" type="date" value={to} onChange={(e) => { setTo(e.target.value); table.resetPage(); }} /></Field>
        </div>
      </Card>
      <DataTable
        testId="audit-table"
        caption={t('nav.auditLogs')} columns={columns} rows={query.data?.data} rowKey={(l) => l.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
        empty={{ title: t('audit.empty'), description: t('audit.emptyHint') }} page={table.page} totalPages={query.data?.meta.totalPages} total={query.data?.meta.total} pageSize={table.pageSize} onPageChange={table.setPage} sort={table.sort} onSortChange={table.setSort}
        onRowClick={setOpen}
        toolbar={<><SearchInput value={table.q} onChange={table.setQ} label={t('audit.search')} /><Button variant="ghost" size="sm" onClick={reset}>{t('common.resetFilters')}</Button><span className="ms-auto text-xs text-muted">{t('audit.readOnly')}</span></>}
      />
      <Drawer open={open !== null} onOpenChange={(o) => { if (!o) setOpen(null); }} title={open?.action ?? ''} description={t('audit.entry')} testId="audit-drawer">
        {open ? (
          <div className="space-y-5">
            <DefList items={[
              { label: t('audit.time'), value: formatDateTime(open.createdAt, locale) },
              { label: t('audit.result'), value: <StatusBadge status={open.result} label={te('status', open.result)} /> },
              { label: t('audit.actor'), value: open.actorEmail ?? t('approvals.system') },
              { label: t('common.company'), value: open.companyId ? companyName(open.companyId) : '—' },
              { label: t('audit.target'), value: open.targetType ? `${open.targetType}${open.targetId ? ` · ${open.targetId}` : ''}` : '—' },
              { label: t('audit.ip'), value: open.ip ?? '—' },
              { label: t('audit.requestId'), value: <span className="font-mono text-xs">{open.requestId ?? '—'}</span> },
              { label: t('audit.userAgent'), value: <span className="text-xs">{open.userAgent ?? '—'}</span> },
            ]} />
            <section>
              <h3 className="mb-2 text-sm font-semibold text-fg">{t('audit.changes')}</h3>
              {open.changes === null || open.changes === undefined ? <p className="text-sm text-muted">{t('audit.noChanges')}</p> : <pre dir="ltr" className="max-h-96 relative overflow-auto rounded-xl border border-line bg-surface-2 p-3 text-xs leading-5 text-fg">{JSON.stringify(open.changes, null, 2)}</pre>}
            </section>
          </div>
        ) : null}
      </Drawer>
    </>
  );
}
