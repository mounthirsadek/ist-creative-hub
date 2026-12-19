'use client';

import { useState } from 'react';
import { Eye, FileBadge, Pencil, Plus } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage, type Paged } from '@/lib/api';
import { useApiQuery, useInvalidate, usePagedQuery } from '@/lib/query';
import { useTableState, useUrlParam } from '@/lib/hooks';
import type { Asset, LicenseRecord } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable, SearchInput, type Column } from '@/components/ui/data-table';
import { Dialog, Drawer } from '@/components/ui/dialog';
import { RowMenu } from '@/components/ui/menu';
import { AutoForm } from '@/components/ui/auto-form';
import { Select } from '@/components/ui/input';
import { Alert, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { useCompanies } from '@/components/layout/company-context';
import { DefList, ExternalLink, ProviderName, useAllProjects, useProviders } from '@/components/shared';
import { dateNullable, dateReq, httpsUrl, opt, optNullable, req } from '@/lib/zod';
import { daysUntil, formatDate, toDateInput } from '@/lib/format';

const schema = z.object({
  companyId: req(), projectId: optNullable(), providerKey: req(60), licenseHolder: req(200), resourceId: req(200), resourceTitle: opt(300), licenseType: req(120), licenseDate: dateReq, expiresAt: dateNullable,
  usageRestrictions: opt(4000), sourceUrl: httpsUrl, certificateAssetId: optNullable(), notes: opt(2000),
});

export default function LicensesPage() {
  const { t, locale } = useI18n();
  const { can } = useAuth();
  const manage = can('licenses.manage');
  const table = useTableState();
  const { companies, companyId } = useCompanies();
  const providers = useProviders();
  const [providerKey, setProviderKey] = useState('');
  const query = usePagedQuery<LicenseRecord>('/licenses', { ...table.params, companyId: companyId ?? undefined, providerKey: providerKey || undefined });
  const invalidate = useInvalidate();
  const [openId, setOpenId] = useUrlParam('id');
  const [editing, setEditing] = useState<LicenseRecord | 'new' | null>(null);
  const current = editing && editing !== 'new' ? editing : null;
  const formCompany = current?.companyId ?? companyId ?? companies[0]?.id;
  const projects = useAllProjects(formCompany);
  const certificates = useApiQuery<Paged<Asset>>(manage && editing ? '/assets' : null, { kind: 'LICENSE_CERTIFICATE', pageSize: 100, companyId: formCompany });
  const expiry = (l: LicenseRecord) => {
    const d = daysUntil(l.expiresAt);
    if (d === null) return <Badge>{t('licenses.perpetual')}</Badge>;
    return <span className="whitespace-nowrap">{formatDate(l.expiresAt, locale)} {d < 0 ? <Badge tone="danger">{t('subscriptions.expired')}</Badge> : d <= 30 ? <Badge tone="warning">{t('common.daysLeft', { n: d })}</Badge> : null}</span>;
  };

  const columns: Column<LicenseRecord>[] = [
    { key: 'resource', header: t('licenses.resource'), primary: true, cell: (l) => <span className="block max-w-72"><span className="block truncate font-medium">{l.resourceTitle ?? l.resourceId}</span><span className="block truncate text-xs text-muted">{l.resourceId}</span></span> },
    { key: 'provider', header: t('common.provider'), cell: (l) => <ProviderName providerKey={l.providerKey} isMock={false} /> },
    { key: 'type', header: t('licenses.licenseType'), cell: (l) => l.licenseType },
    { key: 'holder', header: t('licenses.holder'), cell: (l) => l.licenseHolder, hideOnMobile: true },
    { key: 'project', header: t('common.project'), cell: (l) => l.project?.name ?? '—' },
    { key: 'date', header: t('licenses.licenseDate'), sortField: 'licenseDate', cell: (l) => formatDate(l.licenseDate, locale) },
    { key: 'expires', header: t('subscriptions.expires'), cell: expiry },
  ];

  return (
    <>
      <PageHeader title={t('nav.licenses')} description={t('licenses.subtitle')} actions={manage ? <Button onClick={() => setEditing('new')} data-testid="create-button"><Plus aria-hidden className="size-4" />{t('licenses.add')}</Button> : undefined} />
      <DataTable
        testId="licenses-table"
        caption={t('nav.licenses')} columns={columns} rows={query.data?.data} rowKey={(l) => l.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
        empty={{ title: t('licenses.empty'), description: t('licenses.emptyHint') }} page={table.page} totalPages={query.data?.meta.totalPages} total={query.data?.meta.total} pageSize={table.pageSize} onPageChange={table.setPage} sort={table.sort} onSortChange={table.setSort}
        onRowClick={(l) => setOpenId(l.id)}
        toolbar={
          <>
            <SearchInput value={table.q} onChange={table.setQ} label={t('licenses.search')} />
            <Select aria-label={t('common.provider')} className="sm:w-52" value={providerKey} onChange={(e) => { setProviderKey(e.target.value); table.resetPage(); }} placeholder={t('common.allProviders')} options={(providers.data ?? []).map((p) => ({ value: p.key, label: p.name }))} />
          </>
        }
        rowActions={(l) => <RowMenu label={t('common.actions')} actions={[
          { key: 'view', label: t('common.viewDetails'), icon: Eye, onSelect: () => setOpenId(l.id) },
          { key: 'edit', label: t('common.edit'), icon: Pencil, hidden: !manage, onSelect: () => setEditing(l) },
        ]} />}
      />
      <LicenseDrawer id={openId} onClose={() => setOpenId(null)} />
      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={current ? t('licenses.edit') : t('licenses.add')} description={t('licenses.formHint')} size="lg" testId="license-dialog">
        {editing ? (
          <AutoForm
            key={current?.id ?? 'new'}
            schema={schema}
            defaultValues={{
              companyId: formCompany ?? '', projectId: current?.projectId ?? '', providerKey: current?.providerKey ?? providers.data?.[0]?.key ?? '', licenseHolder: current?.licenseHolder ?? '', resourceId: current?.resourceId ?? '', resourceTitle: current?.resourceTitle ?? '',
              licenseType: current?.licenseType ?? '', licenseDate: toDateInput(current?.licenseDate ?? new Date()), expiresAt: toDateInput(current?.expiresAt), usageRestrictions: current?.usageRestrictions ?? '', sourceUrl: current?.sourceUrl ?? '', certificateAssetId: current?.certificateAssetId ?? '', notes: current?.notes ?? '',
            }}
            fields={[
              { name: 'resourceTitle', label: t('licenses.resourceTitle') },
              { name: 'resourceId', label: t('licenses.resourceId'), required: true },
              { name: 'providerKey', label: t('common.provider'), required: true, type: 'select', options: (providers.data ?? []).map((p) => ({ value: p.key, label: p.name })) },
              { name: 'licenseType', label: t('licenses.licenseType'), required: true, placeholder: 'Commercial' },
              { name: 'companyId', label: t('common.company'), required: true, type: 'select', options: companies.map((c) => ({ value: c.id, label: c.name })), disabled: !!current || companies.length <= 1 },
              { name: 'projectId', label: t('common.project'), type: 'select', options: projects.options, emptyOption: t('common.noProject') },
              { name: 'licenseHolder', label: t('licenses.holder'), required: true, hint: t('licenses.holderHint') },
              { name: 'sourceUrl', label: t('licenses.sourceUrl'), required: true, type: 'url', placeholder: 'https://' },
              { name: 'licenseDate', label: t('licenses.licenseDate'), required: true, type: 'date' },
              { name: 'expiresAt', label: t('subscriptions.expires'), type: 'date', hint: t('licenses.expiresHint') },
              { name: 'certificateAssetId', label: t('licenses.certificate'), type: 'select', emptyOption: t('common.none'), options: (certificates.data?.data ?? []).map((a) => ({ value: a.id, label: a.title })), span: 2, hint: t('licenses.certificateHint') },
              { name: 'usageRestrictions', label: t('licenses.usageRestrictions'), type: 'textarea', span: 2 },
              { name: 'notes', label: t('common.notes'), type: 'textarea', span: 2 },
            ]}
            onCancel={() => setEditing(null)}
            onSubmit={async (v) => {
              const body = { ...v, companyId: v.companyId || formCompany, usageRestrictions: v.usageRestrictions ?? '', notes: v.notes ?? '' };
              if (current) await api.patch(`/licenses/${current.id}`, body);
              else await api.post('/licenses', body);
              invalidate('/licenses');
              setEditing(null);
            }}
          />
        ) : null}
      </Dialog>
    </>
  );
}

function LicenseDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t, locale } = useI18n();
  const q = useApiQuery<LicenseRecord>(id ? `/licenses/${id}` : null);
  const l = q.data;
  return (
    <Drawer open={id !== null} onOpenChange={(o) => { if (!o) onClose(); }} title={l?.resourceTitle ?? l?.resourceId ?? t('licenses.details')} description={t('licenses.details')} testId="license-drawer">
      {q.error ? <ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /> : !l ? <SkeletonRows /> : (
        <div className="space-y-5">
          <DefList items={[
            { label: t('common.provider'), value: <ProviderName providerKey={l.providerKey} isMock={false} /> },
            { label: t('licenses.licenseType'), value: l.licenseType },
            { label: t('licenses.holder'), value: l.licenseHolder },
            { label: t('licenses.resourceId'), value: l.resourceId },
            { label: t('common.company'), value: l.companyName ?? '—' },
            { label: t('common.project'), value: l.project ? `${l.project.name} · ${l.project.code}` : '—' },
            { label: t('licenses.licenseDate'), value: formatDate(l.licenseDate, locale) },
            { label: t('subscriptions.expires'), value: l.expiresAt ? formatDate(l.expiresAt, locale) : t('licenses.perpetual') },
            { label: t('licenses.registeredBy'), value: l.registeredByName ?? '—' },
            { label: t('licenses.sourceUrl'), value: <ExternalLink href={l.sourceUrl}>{t('resources.viewOnProvider')}</ExternalLink> },
          ]} />
          {l.usageRestrictions ? <Alert tone="warning" title={t('licenses.usageRestrictions')}><span className="whitespace-pre-line">{l.usageRestrictions}</span></Alert> : null}
          {l.notes ? <p className="text-sm leading-6 whitespace-pre-line text-muted">{l.notes}</p> : null}
          <section className="rounded-xl border border-line p-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-fg"><FileBadge aria-hidden className="size-4 text-accent-strong" />{t('licenses.certificate')}</h3>
            {l.certificateUrl ? <ExternalLink href={l.certificateUrl} className="mt-1.5 text-sm">{t('licenses.openCertificate')}</ExternalLink> : <p className="mt-1 text-sm text-muted">{t('licenses.noCertificate')}</p>}
          </section>
        </div>
      )}
    </Drawer>
  );
}
