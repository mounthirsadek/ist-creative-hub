'use client';

import { useState } from 'react';
import { CheckCircle2, Plug, Plus, Power, PowerOff, RefreshCw, Scale, Settings2, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useApiQuery, useInvalidate } from '@/lib/query';
import type { Connection } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge, MockBadge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { RowMenu } from '@/components/ui/menu';
import { AutoForm } from '@/components/ui/auto-form';
import { Alert, EmptyState, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { DefList } from '@/components/shared';
import { ConnectionWizard } from './wizard';
import { num, opt } from '@/lib/zod';
import { formatDateTime, formatNumber } from '@/lib/format';

const STATUSES = ['CONNECTED', 'DISCONNECTED', 'EXPIRED', 'INVALID_CREDENTIALS', 'INSUFFICIENT_PERMISSIONS', 'RATE_LIMITED', 'MANUAL_WORKFLOW', 'CONFIGURATION_REQUIRED'];
const reconcileSchema = z.object({ balance: num({ min: 0, int: true }), note: opt(500) });

export default function IntegrationsPage() {
  const { t, te, locale } = useI18n();
  const q = useApiQuery<Connection[]>('/providers/connections');
  const invalidate = useInvalidate();
  const [wizard, setWizard] = useState<{ connectionId: string | null } | null>(null);
  const [reconciling, setReconciling] = useState<Connection | null>(null);
  const [deleting, setDeleting] = useState<Connection | null>(null);
  const inv = ['/providers', '/dashboard', '/system'];
  const verify = useApiMutation((id: string) => api.post<{ message: string; connection: Connection }>(`/providers/connections/${id}/verify`), { invalidate: inv, successMessage: (d) => d.message });
  const setEnabled = useApiMutation((v: { id: string; on: boolean }) => api.post(`/providers/connections/${v.id}/${v.on ? 'enable' : 'disable'}`), { invalidate: inv, successMessage: (_d, v) => (v.on ? t('integrations.enabled') : t('integrations.disabled')) });
  const remove = useApiMutation((id: string) => api.delete(`/providers/connections/${id}`), { invalidate: inv, successMessage: t('integrations.deleted'), onSuccess: () => setDeleting(null) });

  return (
    <>
      <PageHeader title={t('nav.integrations')} description={t('integrations.subtitle')} actions={<Button onClick={() => setWizard({ connectionId: null })} data-testid="new-connection"><Plus aria-hidden className="size-4" />{t('integrations.newConnection')}</Button>} />
      {q.error ? <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /></Card> : !q.data ? <Card><CardBody className="pt-5"><SkeletonRows /></CardBody></Card> : q.data.length === 0 ? (
        <Card><EmptyState icon={Plug} title={t('integrations.empty')} description={t('integrations.emptyHint')} action={<Button onClick={() => setWizard({ connectionId: null })}>{t('integrations.newConnection')}</Button>} /></Card>
      ) : (
        <ul className="grid gap-4 xl:grid-cols-2" data-testid="connection-list">
          {q.data.map((c) => (
            <li key={c.id}>
              <Card data-testid="connection-card" data-status={c.status} className="h-full">
                <CardHeader
                  title={<span className="flex flex-wrap items-center gap-2">{c.name}{c.mode === 'MOCK' ? <MockBadge label={t('common.mock')} /> : null}</span>}
                  description={<>{c.provider.name} · {te('connectionMode', c.mode)}{c.accountType ? ` · ${c.accountType}` : ''}</>}
                  action={<RowMenu label={t('common.actions')} actions={[
                    { key: 'configure', label: c.wizardStep < 10 ? t('integrations.continueSetup') : t('integrations.configure'), icon: Settings2, onSelect: () => setWizard({ connectionId: c.id }) },
                    { key: 'verify', label: t('integrations.verify'), icon: RefreshCw, onSelect: () => verify.mutate(c.id) },
                    { key: 'enable', label: t('common.enable'), icon: Power, hidden: c.enabled, onSelect: () => setEnabled.mutate({ id: c.id, on: true }) },
                    { key: 'disable', label: t('common.disable'), icon: PowerOff, hidden: !c.enabled, onSelect: () => setEnabled.mutate({ id: c.id, on: false }) },
                    { key: 'reconcile', label: t('integrations.reconcile'), icon: Scale, onSelect: () => setReconciling(c) },
                    { key: 'delete', label: t('common.delete'), icon: Trash2, destructive: true, onSelect: () => setDeleting(c) },
                  ]} />}
                />
                <CardBody className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    <StatusBadge status={c.status} label={te('connectionStatus', c.status)} />
                    <StatusBadge status={c.enabled ? 'ENABLED' : 'DISABLED'} label={te('status', c.enabled ? 'ENABLED' : 'DISABLED')} />
                    {c.wizardStep < 10 ? <Badge tone="warning">{t('integrations.setupStep', { n: c.wizardStep })}</Badge> : <Badge tone="success"><CheckCircle2 aria-hidden className="me-1 inline size-3" />{t('integrations.setupComplete')}</Badge>}
                  </div>
                  {c.lastError ? <Alert tone="danger">{c.lastError}</Alert> : null}
                  <DefList items={[
                    { label: t('integrations.credentials'), value: c.mode !== 'LIVE' ? t('integrations.notRequired') : c.hasCredentials ? <span className="font-mono" dir="ltr">{c.credentialsHint}</span> : t('integrations.notSet') },
                    { label: t('integrations.lastVerified'), value: c.lastVerifiedAt ? formatDateTime(c.lastVerifiedAt, locale) : t('integrations.never') },
                    { label: t('integrations.manualBalance'), value: c.manualBalance !== null ? <>{formatNumber(c.manualBalance, locale)} <span className="text-xs text-muted">({formatDateTime(c.manualBalanceAt, locale)})</span></> : t('integrations.notRecorded') },
                    { label: t('integrations.disclosure'), value: c.mode === 'LIVE' ? (c.disclosedToProvider ? t('integrations.disclosed') : t('integrations.notDisclosed')) : t('integrations.notRequired') },
                  ]} />
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Card className="mt-6">
        <CardHeader title={t('integrations.statusLegend')} description={t('integrations.statusLegendHint')} />
        <CardBody>
          <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="status-legend">
            {STATUSES.map((s) => (
              <div key={s} className="rounded-xl border border-line p-3"><dt><StatusBadge status={s} label={te('connectionStatus', s)} /></dt><dd className="mt-1.5 text-xs leading-5 text-muted">{t(`integrations.statusHelp.${s}`)}</dd></div>
            ))}
          </dl>
        </CardBody>
      </Card>

      {wizard ? <ConnectionWizard connectionId={wizard.connectionId} onClose={() => { setWizard(null); invalidate(...inv); }} /> : null}

      <Dialog open={reconciling !== null} onOpenChange={(o) => { if (!o) setReconciling(null); }} title={t('integrations.reconcileTitle', { name: reconciling?.name ?? '' })} description={t('integrations.reconcileHint')} testId="reconcile-dialog">
        {reconciling ? <AutoForm schema={reconcileSchema} columns={1} defaultValues={{ balance: reconciling.manualBalance?.toString() ?? '', note: '' }} onCancel={() => setReconciling(null)} submitLabel={t('integrations.reconcile')}
          fields={[{ name: 'balance', label: t('integrations.providerBalance'), required: true, type: 'number', min: 0 }, { name: 'note', label: t('common.notes'), type: 'textarea' }]}
          onSubmit={async (v) => { await api.post(`/providers/connections/${reconciling.id}/reconcile`, v); invalidate(...inv, '/credits'); setReconciling(null); }} /> : null}
      </Dialog>
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null); }} title={t('integrations.deleteTitle', { name: deleting?.name ?? '' })} description={t('integrations.deleteBody')} destructive confirmLabel={t('common.delete')} loading={remove.isPending} onConfirm={() => { if (deleting) remove.mutate(deleting.id); }} />
    </>
  );
}
