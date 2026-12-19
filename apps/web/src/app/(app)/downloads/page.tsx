'use client';

import { useState } from 'react';
import { Ban, CheckCircle2, Download, Eye } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useApiQuery, usePagedQuery } from '@/lib/query';
import { useTableState, useUrlParam } from '@/lib/hooks';
import type { DownloadDetail, DownloadRequest, DownloadResult } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable, SearchInput, type Column } from '@/components/ui/data-table';
import { Select } from '@/components/ui/input';
import { Tabs, TabPanel } from '@/components/ui/tabs';
import { Dialog, Drawer } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { RowMenu } from '@/components/ui/menu';
import { Alert, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { AutoForm } from '@/components/ui/auto-form';
import { DefList, ExternalLink, ProviderName, useProviders } from '@/components/shared';
import { DownloadOutcome, ManualInstructions } from '@/components/download-flow';
import { formatBytes, formatDateTime } from '@/lib/format';
import { opt } from '@/lib/zod';

const STATUSES = ['PENDING_APPROVAL', 'APPROVED', 'AWAITING_EMPLOYEE', 'PROCESSING', 'COMPLETED', 'FAILED', 'REJECTED', 'CANCELLED', 'EXPIRED'];
const reportSchema = z.object({ fileFormat: opt(20), licenseType: opt(120), notes: opt(1000) });

export default function DownloadsPage() {
  const { t, te, locale } = useI18n();
  const { user, can } = useAuth();
  const canViewAll = can('downloads.view_all');
  const [view, setView] = useState('mine');
  const [status, setStatus] = useState('');
  const [providerKey, setProviderKey] = useState('');
  const table = useTableState();
  const providers = useProviders();
  const [openId, setOpenId] = useUrlParam('id');
  const [reporting, setReporting] = useState<DownloadRequest | null>(null);
  const [cancelling, setCancelling] = useState<DownloadRequest | null>(null);
  const [delivered, setDelivered] = useState<DownloadResult | null>(null);

  const query = usePagedQuery<DownloadRequest>('/downloads', { ...table.params, status: status || undefined, providerKey: providerKey || undefined, view: view === 'all' ? 'all' : undefined });
  const inv = ['/downloads', '/credits', '/dashboard', '/licenses', '/approvals'];
  const execute = useApiMutation((id: string) => api.post<DownloadResult>(`/downloads/${id}/execute`), { invalidate: inv, onSuccess: (res) => setDelivered(res) });
  const cancel = useApiMutation((id: string) => api.post(`/downloads/${id}/cancel`), { invalidate: inv, successMessage: t('downloads.cancelled'), onSuccess: () => setCancelling(null) });

  const mine = (r: DownloadRequest) => r.userId === user?.id;
  const columns: Column<DownloadRequest>[] = [
    { key: 'title', header: t('downloads.resource'), primary: true, cell: (r) => <span className="block max-w-72 truncate font-medium">{r.resourceTitle}</span> },
    { key: 'provider', header: t('common.provider'), cell: (r) => <ProviderName providerKey={r.providerKey} /> },
    ...(view === 'all' ? [{ key: 'user', header: t('common.employee'), cell: (r: DownloadRequest) => r.userName ?? '—' }] : []),
    { key: 'project', header: t('common.project'), cell: (r) => r.project?.name ?? '—', hideOnMobile: true },
    { key: 'workflow', header: t('downloads.workflow'), cell: (r) => <Badge tone={r.workflow === 'MANUAL' ? 'info' : 'neutral'}>{te('workflow', r.workflow)}</Badge>, hideOnMobile: true },
    { key: 'credits', header: t('common.credits'), align: 'end', cell: (r) => (r.actualCredits !== null ? r.actualCredits : <span title={t('common.estimated')}>~{r.estimatedCredits}</span>) },
    { key: 'status', header: t('common.status'), cell: (r) => <StatusBadge status={r.status} label={te('downloadStatus', r.status)} /> },
    { key: 'createdAt', header: t('common.requested'), sortField: 'createdAt', cell: (r) => <span className="whitespace-nowrap">{formatDateTime(r.createdAt, locale)}</span> },
  ];

  return (
    <>
      <PageHeader title={t('nav.downloads')} description={t('downloads.subtitle')} />
      <Tabs label={t('nav.downloads')} value={view} onValueChange={(v) => { setView(v); table.resetPage(); }} tabs={[{ value: 'mine', label: t('downloads.mine') }, { value: 'all', label: t('downloads.all'), hidden: !canViewAll }]}>
        <TabPanel value={view}>
          <DataTable
            testId="downloads-table"
            caption={t('nav.downloads')}
            columns={columns}
            rows={query.data?.data}
            rowKey={(r) => r.id}
            loading={query.isLoading}
            error={query.error}
            onRetry={() => void query.refetch()}
            empty={{ title: t('downloads.empty'), description: t('downloads.emptyHint') }}
            page={table.page}
            totalPages={query.data?.meta.totalPages}
            total={query.data?.meta.total}
            pageSize={table.pageSize}
            onPageChange={table.setPage}
            sort={table.sort}
            onSortChange={table.setSort}
            onRowClick={(r) => setOpenId(r.id)}
            toolbar={
              <>
                <SearchInput value={table.q} onChange={table.setQ} label={t('downloads.searchLabel')} />
                <Select aria-label={t('common.status')} className="sm:w-48" value={status} onChange={(e) => { setStatus(e.target.value); table.resetPage(); }} placeholder={t('common.allStatuses')} options={STATUSES.map((s) => ({ value: s, label: te('downloadStatus', s) }))} />
                <Select aria-label={t('common.provider')} className="sm:w-48" value={providerKey} onChange={(e) => { setProviderKey(e.target.value); table.resetPage(); }} placeholder={t('common.allProviders')} options={(providers.data ?? []).map((p) => ({ value: p.key, label: p.name }))} />
              </>
            }
            rowActions={(r) => (
              <RowMenu label={t('common.actions')} actions={[
                { key: 'view', label: t('common.viewDetails'), icon: Eye, onSelect: () => setOpenId(r.id) },
                { key: 'execute', label: t('downloads.downloadNow'), icon: Download, hidden: !(mine(r) && r.status === 'APPROVED' && r.workflow === 'API'), onSelect: () => execute.mutate(r.id) },
                { key: 'report', label: t('downloads.reportCompleted'), icon: CheckCircle2, hidden: !(mine(r) && r.status === 'AWAITING_EMPLOYEE'), onSelect: () => setReporting(r) },
                { key: 'cancel', label: t('downloads.cancelRequest'), icon: Ban, destructive: true, hidden: !(mine(r) && ['PENDING_APPROVAL', 'APPROVED', 'AWAITING_EMPLOYEE'].includes(r.status)), onSelect: () => setCancelling(r) },
              ]} />
            )}
          />
        </TabPanel>
      </Tabs>

      <DetailDrawer id={openId} onClose={() => setOpenId(null)} isMine={mine} onExecute={(id) => execute.mutate(id)} executing={execute.isPending} onReport={setReporting} onCancel={setCancelling} />

      <Dialog open={reporting !== null} onOpenChange={(o) => { if (!o) setReporting(null); }} title={t('downloads.reportTitle')} description={t('downloads.reportBody')} testId="report-dialog">
        {reporting ? (
          <AutoForm
            schema={reportSchema}
            defaultValues={{ fileFormat: '', licenseType: '', notes: '' }}
            fields={[
              { name: 'fileFormat', label: t('downloads.fileFormat'), placeholder: 'zip' },
              { name: 'licenseType', label: t('licenses.licenseType'), hint: t('downloads.licenseTypeHint') },
              { name: 'notes', label: t('common.notes'), type: 'textarea', span: 2 },
            ]}
            submitLabel={t('downloads.confirmCompleted')}
            onCancel={() => setReporting(null)}
            onSubmit={async (v) => {
              await api.post(`/downloads/${reporting.id}/report`, v);
              setReporting(null);
              execute.reset();
              void query.refetch();
            }}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog open={cancelling !== null} onOpenChange={(o) => { if (!o) setCancelling(null); }} title={t('downloads.cancelTitle')} description={cancelling?.resourceTitle} destructive confirmLabel={t('downloads.cancelRequest')} loading={cancel.isPending} onConfirm={() => { if (cancelling) cancel.mutate(cancelling.id); }} />
      <Dialog open={delivered !== null} onOpenChange={(o) => { if (!o) setDelivered(null); }} title={t('downloads.readyTitle')}>
        {delivered ? <DownloadOutcome result={delivered} /> : null}
      </Dialog>
    </>
  );
}

function DetailDrawer({ id, onClose, isMine, onExecute, executing, onReport, onCancel }: { id: string | null; onClose: () => void; isMine: (r: DownloadRequest) => boolean; onExecute: (id: string) => void; executing: boolean; onReport: (r: DownloadRequest) => void; onCancel: (r: DownloadRequest) => void }) {
  const { t, te, locale } = useI18n();
  const q = useApiQuery<DownloadDetail>(id ? `/downloads/${id}` : null);
  const d = q.data;
  return (
    <Drawer open={id !== null} onOpenChange={(o) => { if (!o) onClose(); }} title={d?.resourceTitle ?? t('downloads.detailTitle')} description={t('downloads.detailTitle')} testId="download-drawer"
      footer={d && isMine(d) ? (
        <>
          {['PENDING_APPROVAL', 'APPROVED', 'AWAITING_EMPLOYEE'].includes(d.status) ? <Button variant="outline" onClick={() => onCancel(d)}>{t('downloads.cancelRequest')}</Button> : null}
          {d.status === 'AWAITING_EMPLOYEE' ? <Button onClick={() => onReport(d)} data-testid="report-completed">{t('downloads.reportCompleted')}</Button> : null}
          {d.status === 'APPROVED' && d.workflow === 'API' ? <Button onClick={() => onExecute(d.id)} loading={executing} data-testid="execute-download"><Download aria-hidden className="size-4" />{t('downloads.downloadNow')}</Button> : null}
        </>
      ) : undefined}
    >
      {q.error ? <ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /> : !d ? <SkeletonRows /> : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={d.status} label={te('downloadStatus', d.status)} />
            <Badge tone={d.workflow === 'MANUAL' ? 'info' : 'neutral'}>{te('workflow', d.workflow)}</Badge>
            {d.approvalStatus !== 'NOT_REQUIRED' ? <Badge>{t('downloads.approval')}: {te('status', d.approvalStatus)}</Badge> : null}
          </div>
          {d.failureReason ? <Alert tone="danger">{d.failureReason}</Alert> : null}
          {d.status === 'PENDING_APPROVAL' ? <Alert tone="warning">{t('downloads.pendingBody')}</Alert> : null}
          <DefList items={[
            { label: t('common.provider'), value: <ProviderName providerKey={d.providerKey} /> },
            { label: t('common.project'), value: d.project ? `${d.project.name} · ${d.project.code}` : '—' },
            { label: t('downloads.resourceType'), value: d.resourceType ?? '—' },
            { label: t('downloads.fileFormat'), value: d.fileFormat ? `${d.fileFormat.toUpperCase()}${d.fileSizeBytes ? ` · ${formatBytes(d.fileSizeBytes, locale)}` : ''}` : '—' },
            { label: t('downloads.estimatedCredits'), value: <>{d.estimatedCredits} <Badge tone="warning">{t('common.estimated')}</Badge></> },
            { label: t('downloads.actualCredits'), value: d.actualCredits ?? '—' },
            { label: t('common.requested'), value: formatDateTime(d.createdAt, locale) },
            { label: t('downloads.completedAt'), value: formatDateTime(d.completedAt, locale) },
            { label: t('common.justification'), value: d.justification ?? '—' },
            { label: t('resources.source'), value: <ExternalLink href={d.resourceUrl}>{t('resources.viewOnProvider')}</ExternalLink> },
          ]} />
          {d.instructions && ['AWAITING_EMPLOYEE', 'PENDING_APPROVAL', 'APPROVED'].includes(d.status) ? <ManualInstructions instructions={d.instructions} /> : null}
          {d.license ? (
            <section className="rounded-xl border border-line p-4">
              <h3 className="text-sm font-semibold text-fg">{t('downloads.licenseRecord')}</h3>
              <p className="mt-1 text-sm text-fg/90">{d.license.licenseType} · {d.license.licenseHolder}</p>
            </section>
          ) : null}
          <section>
            <h3 className="mb-2 text-sm font-semibold text-fg">{t('downloads.deliveryLog')}</h3>
            {d.transactions.length === 0 ? <p className="text-sm text-muted">{t('downloads.noDeliveries')}</p> : (
              <ul className="divide-y divide-line rounded-xl border border-line">
                {d.transactions.map((tx) => (
                  <li key={tx.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-[13px]">
                    <StatusBadge status={tx.success ? 'SUCCESS' : 'FAILURE'} label={te('status', tx.success ? 'SUCCESS' : 'FAILURE')} />
                    <span className="text-fg">{formatDateTime(tx.executedAt, locale)}</span>
                    <span className="text-muted">{te('deliveredVia', tx.deliveredVia)}</span>
                    {tx.creditsCharged !== null ? <span className="ms-auto tabular text-fg">{t('common.nCredits', { n: tx.creditsCharged })}</span> : null}
                    {tx.error ? <span className="basis-full text-danger">{tx.error}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Drawer>
  );
}
