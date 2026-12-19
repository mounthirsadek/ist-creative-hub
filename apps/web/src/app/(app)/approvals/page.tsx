'use client';

import { useId, useState } from 'react';
import { Check, ClipboardCheck, Pencil, Plus, Trash2, X } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useApiQuery, useInvalidate, usePagedQuery } from '@/lib/query';
import { useTableState, useUrlParam } from '@/lib/hooks';
import type { ApprovalRequest, ApprovalRule, Role } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { DataTable, type Column } from '@/components/ui/data-table';
import { Dialog, Drawer } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { RowMenu } from '@/components/ui/menu';
import { AutoForm } from '@/components/ui/auto-form';
import { Field, Select, Textarea } from '@/components/ui/input';
import { Tabs, TabPanel } from '@/components/ui/tabs';
import { Alert, EmptyState, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { DefList, ExternalLink, useProviders } from '@/components/shared';
import { optNullable, optNum, num, req } from '@/lib/zod';
import { formatDateTime, formatRelative, humanize } from '@/lib/format';

const TYPES = ['DOWNLOAD', 'GENERATION', 'CREDIT_ALLOCATION', 'SUBSCRIPTION_PURCHASE'];
const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'COMPLETED'];
const ruleSchema = z.object({
  name: req(120), type: req(), priority: num({ min: 0, int: true }), enabled: z.boolean(), providerKey: optNullable(), resourceType: optNullable(), minCreditCost: optNum({ min: 0, int: true }), minMonthlyCredits: optNum({ min: 0, int: true }),
  autoApprove: z.boolean(), approverRoleKey: optNullable(), expiresAfterHours: num({ min: 1, int: true }),
});

export default function ApprovalsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const decide = can('approvals.decide');
  const rules = can('approvals.manage_rules');
  const [tab, setTab] = useState(decide ? 'inbox' : 'mine');
  const [openId, setOpenId] = useUrlParam('id');
  return (
    <>
      <PageHeader title={t('nav.approvals')} description={t('approvals.subtitle')} />
      <Tabs label={t('nav.approvals')} value={tab} onValueChange={setTab} tabs={[{ value: 'inbox', label: t('approvals.inbox'), hidden: !decide }, { value: 'mine', label: t('approvals.mine') }, { value: 'rules', label: t('approvals.rules'), hidden: !rules }]}>
        {decide ? <TabPanel value="inbox"><RequestList view="inbox" onOpen={setOpenId} /></TabPanel> : null}
        <TabPanel value="mine"><RequestList view="mine" onOpen={setOpenId} /></TabPanel>
        {rules ? <TabPanel value="rules"><Rules /></TabPanel> : null}
      </Tabs>
      <ApprovalDrawer id={openId} onClose={() => setOpenId(null)} />
    </>
  );
}

function RequestList({ view, onOpen }: { view: 'inbox' | 'mine'; onOpen: (id: string) => void }) {
  const { t, te, locale } = useI18n();
  const table = useTableState();
  const [status, setStatus] = useState(view === 'inbox' ? 'PENDING' : '');
  const [type, setType] = useState('');
  const query = usePagedQuery<ApprovalRequest>('/approvals', { page: table.page, pageSize: table.pageSize, view, status: status || undefined, type: type || undefined });
  const columns: Column<ApprovalRequest>[] = [
    { key: 'title', header: t('approvals.request'), primary: true, cell: (r) => <span className="block max-w-96 whitespace-normal"><span className="block font-medium">{r.title}</span>{r.summary ? <span className="line-clamp-1 block text-xs text-muted">{r.summary}</span> : null}</span> },
    { key: 'type', header: t('approvals.type'), cell: (r) => <Badge>{te('approvalType', r.type)}</Badge> },
    ...(view === 'inbox' ? [{ key: 'requester', header: t('approvals.requester'), cell: (r: ApprovalRequest) => r.requesterName ?? '—' }] : []),
    { key: 'status', header: t('common.status'), cell: (r) => <StatusBadge status={r.status} label={te('status', r.status)} /> },
    { key: 'created', header: t('common.requested'), cell: (r) => <span className="whitespace-nowrap">{formatRelative(r.createdAt, locale)}</span> },
    { key: 'expires', header: t('approvals.expires'), cell: (r) => (r.status === 'PENDING' && r.expiresAt ? <span className="whitespace-nowrap">{formatDateTime(r.expiresAt, locale)}</span> : '—'), hideOnMobile: true },
  ];
  return (
    <DataTable
      testId={`approvals-${view}`}
      caption={view === 'inbox' ? t('approvals.inbox') : t('approvals.mine')} columns={columns} rows={query.data?.data} rowKey={(r) => r.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
      empty={{ title: view === 'inbox' ? t('approvals.emptyInbox') : t('approvals.emptyMine'), description: t('approvals.emptyHint') }}
      page={table.page} totalPages={query.data?.meta.totalPages} total={query.data?.meta.total} pageSize={table.pageSize} onPageChange={table.setPage}
      onRowClick={(r) => onOpen(r.id)}
      toolbar={
        <>
          <Select aria-label={t('common.status')} className="sm:w-48" value={status} onChange={(e) => { setStatus(e.target.value); table.resetPage(); }} placeholder={t('common.allStatuses')} options={STATUSES.map((s) => ({ value: s, label: te('status', s) }))} />
          <Select aria-label={t('approvals.type')} className="sm:w-56" value={type} onChange={(e) => { setType(e.target.value); table.resetPage(); }} placeholder={t('approvals.allTypes')} options={TYPES.map((s) => ({ value: s, label: te('approvalType', s) }))} />
        </>
      }
      rowActions={(r) => <Button variant="outline" size="sm" onClick={() => onOpen(r.id)} data-testid="approval-open">{r.canDecide && r.status === 'PENDING' ? t('approvals.review') : t('common.view')}</Button>}
    />
  );
}

function ApprovalDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t, te, locale } = useI18n();
  const { user } = useAuth();
  const uid = useId();
  const q = useApiQuery<ApprovalRequest>(id ? `/approvals/${id}` : null);
  const r = q.data;
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inv = ['/approvals', '/downloads', '/generations', '/credits', '/dashboard', '/notifications'];
  const finish = () => { setComment(''); setError(null); };
  const decision = useApiMutation((d: 'APPROVED' | 'REJECTED') => api.post(`/approvals/${id}/decision`, { decision: d, comment: comment.trim() || undefined }), { invalidate: inv, toastError: false, successMessage: (_x, d) => (d === 'APPROVED' ? t('approvals.approved') : t('approvals.rejected')), onSuccess: finish });
  const cancel = useApiMutation(() => api.post(`/approvals/${id}/cancel`), { invalidate: inv, successMessage: t('approvals.cancelled') });
  const decideNow = (d: 'APPROVED' | 'REJECTED') => {
    if (d === 'REJECTED' && !comment.trim()) { setError(t('approvals.commentRequired')); return; }
    setError(null);
    decision.mutate(d, { onError: (e) => setError(errorMessage(e, t('common.error'))) });
  };
  const payload = (r?.payload ?? {}) as Record<string, unknown>;
  const payloadItems = Object.entries(payload).filter(([, v]) => v !== null && v !== '' && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')).filter(([k]) => !/Id$/.test(k));
  const pending = r?.status === 'PENDING';

  return (
    <Drawer open={id !== null} onOpenChange={(o) => { if (!o) { finish(); onClose(); } }} title={r?.title ?? t('approvals.details')} description={r ? te('approvalType', r.type) : undefined} testId="approval-drawer"
      footer={r && pending ? (
        <>
          {r.requesterId === user?.id ? <Button variant="outline" loading={cancel.isPending} onClick={() => cancel.mutate()} data-testid="approval-cancel">{t('approvals.cancelRequest')}</Button> : null}
          {r.canDecide ? (
            <>
              <Button variant="danger" loading={decision.isPending && decision.variables === 'REJECTED'} disabled={decision.isPending} onClick={() => decideNow('REJECTED')} data-testid="approval-reject"><X aria-hidden className="size-4" />{t('approvals.reject')}</Button>
              <Button loading={decision.isPending && decision.variables === 'APPROVED'} disabled={decision.isPending} onClick={() => decideNow('APPROVED')} data-testid="approval-approve"><Check aria-hidden className="size-4" />{t('approvals.approve')}</Button>
            </>
          ) : null}
        </>
      ) : undefined}
    >
      {q.error ? <ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /> : !r ? <SkeletonRows /> : (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2"><StatusBadge status={r.status} label={te('status', r.status)} /><Badge>{te('approvalType', r.type)}</Badge></div>
          {r.summary ? <p className="text-sm leading-6 text-fg/90">{r.summary}</p> : null}
          <DefList items={[
            { label: t('approvals.requester'), value: r.requesterName ?? '—' },
            { label: t('common.requested'), value: formatDateTime(r.createdAt, locale) },
            { label: t('approvals.approver'), value: r.approverRoleKey ? t(`roles.names.${r.approverRoleKey}`, undefined, humanize(r.approverRoleKey)) : '—' },
            { label: t('approvals.expires'), value: formatDateTime(r.expiresAt, locale) },
            { label: t('approvals.decidedAt'), value: formatDateTime(r.decidedAt, locale), hidden: !r.decidedAt },
            ...payloadItems.map(([k, v]) => ({ label: t(`approvals.payload.${k}`, undefined, humanize(k)), value: typeof v === 'string' && /^https?:\/\//.test(v) ? <ExternalLink href={v}>{v.length > 48 ? `${v.slice(0, 48)}…` : v}</ExternalLink> : String(v) })),
          ]} />
          <section>
            <h3 className="mb-3 text-sm font-semibold text-fg">{t('approvals.timeline')}</h3>
            <ol className="relative space-y-4 border-s border-line ps-5" data-testid="approval-timeline">
              {r.decisions.map((d) => (
                <li key={d.id} className="relative">
                  <span aria-hidden className="absolute -start-[1.6rem] top-1 size-2.5 rounded-full border-2 border-surface bg-accent" />
                  <p className="text-sm text-fg"><span className="font-medium">{d.actorName ?? t('approvals.system')}</span> · <StatusBadge status={d.toStatus} label={te('status', d.toStatus)} /></p>
                  {d.comment ? <p className="mt-0.5 text-[13px] leading-5 text-fg/85">{d.comment}</p> : null}
                  <p className="text-xs text-muted">{formatDateTime(d.createdAt, locale)}</p>
                </li>
              ))}
            </ol>
          </section>
          {pending && r.canDecide ? (
            <section>
              <Field id={`${uid}-comment`} label={t('approvals.comment')} hint={t('approvals.commentHint')} error={error ?? undefined}>
                <Textarea id={`${uid}-comment`} rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} aria-invalid={error ? true : undefined} data-testid="approval-comment" />
              </Field>
            </section>
          ) : pending && r.requesterId === user?.id ? <Alert tone="info">{t('approvals.waiting')}</Alert> : null}
        </div>
      )}
    </Drawer>
  );
}

function Rules() {
  const { t, te } = useI18n();
  const q = useApiQuery<ApprovalRule[]>('/approvals/rules');
  const roles = useApiQuery<Role[]>('/roles');
  const providers = useProviders();
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState<ApprovalRule | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ApprovalRule | null>(null);
  const remove = useApiMutation((id: string) => api.delete(`/approvals/rules/${id}`), { invalidate: ['/approvals/rules'], successMessage: t('approvals.ruleDeleted'), onSuccess: () => setDeleting(null) });
  const toggle = useApiMutation((r: ApprovalRule) => api.patch(`/approvals/rules/${r.id}`, { enabled: !r.enabled }), { invalidate: ['/approvals/rules'] });
  const current = editing && editing !== 'new' ? editing : null;
  const roleLabel = (k: string | null) => (k ? t(`roles.names.${k}`, undefined, roles.data?.find((r) => r.key === k)?.name ?? humanize(k)) : '—');
  if (q.error) return <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /></Card>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="max-w-2xl text-sm leading-6 text-muted">{t('approvals.rulesHint')}</p><Button onClick={() => setEditing('new')} data-testid="rule-add"><Plus aria-hidden className="size-4" />{t('approvals.addRule')}</Button></div>
      {!q.data ? <Card><CardBody className="pt-5"><SkeletonRows /></CardBody></Card> : q.data.length === 0 ? <Card><EmptyState icon={ClipboardCheck} title={t('approvals.noRules')} description={t('approvals.noRulesHint')} /></Card> : (
        <ul className="space-y-3" data-testid="rule-list">
          {q.data.map((r) => (
            <li key={r.id}>
              <Card className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="text-sm font-semibold text-fg">{r.name}</p>
                  <p className="mt-1 flex flex-wrap gap-1.5">
                    <Badge>{te('approvalType', r.type)}</Badge>
                    {r.providerKey ? <Badge tone="info">{providers.data?.find((p) => p.key === r.providerKey)?.name ?? r.providerKey}</Badge> : null}
                    {r.resourceType ? <Badge>{r.resourceType}</Badge> : null}
                    {r.minCreditCost !== null ? <Badge>{t('approvals.minCost', { n: r.minCreditCost })}</Badge> : null}
                    {r.minMonthlyCredits !== null ? <Badge>{t('approvals.minMonthly', { n: r.minMonthlyCredits })}</Badge> : null}
                    <Badge tone={r.autoApprove ? 'success' : 'accent'}>{r.autoApprove ? t('approvals.autoApprove') : t('approvals.approverIs', { role: roleLabel(r.approverRoleKey) })}</Badge>
                  </p>
                </div>
                <span className="text-xs text-muted">{t('approvals.priorityN', { n: r.priority })} · {t('approvals.expiresAfter', { n: r.expiresAfterHours })}</span>
                <StatusBadge status={r.enabled ? 'ENABLED' : 'DISABLED'} label={te('status', r.enabled ? 'ENABLED' : 'DISABLED')} />
                <RowMenu label={t('common.actions')} actions={[
                  { key: 'edit', label: t('common.edit'), icon: Pencil, onSelect: () => setEditing(r) },
                  { key: 'toggle', label: r.enabled ? t('common.disable') : t('common.enable'), onSelect: () => toggle.mutate(r) },
                  { key: 'delete', label: t('common.delete'), icon: Trash2, destructive: true, onSelect: () => setDeleting(r) },
                ]} />
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={current ? t('approvals.editRule') : t('approvals.addRule')} size="lg" testId="rule-dialog">
        {editing ? (
          <AutoForm
            key={current?.id ?? 'new'}
            schema={ruleSchema}
            defaultValues={{
              name: current?.name ?? '', type: current?.type ?? 'DOWNLOAD', priority: current?.priority.toString() ?? '100', enabled: current?.enabled ?? true, providerKey: current?.providerKey ?? '', resourceType: current?.resourceType ?? '',
              minCreditCost: current?.minCreditCost?.toString() ?? '', minMonthlyCredits: current?.minMonthlyCredits?.toString() ?? '', autoApprove: current?.autoApprove ?? false, approverRoleKey: current?.approverRoleKey ?? 'department_manager', expiresAfterHours: current?.expiresAfterHours.toString() ?? '72',
            }}
            fields={[
              { name: 'name', label: t('common.name'), required: true, span: 2 },
              { name: 'type', label: t('approvals.type'), required: true, type: 'select', options: TYPES.map((s) => ({ value: s, label: te('approvalType', s) })) },
              { name: 'priority', label: t('approvals.priority'), required: true, type: 'number', min: 0, hint: t('approvals.priorityHint') },
              { name: 'providerKey', label: t('common.provider'), type: 'select', emptyOption: t('common.allProviders'), options: (providers.data ?? []).map((p) => ({ value: p.key, label: p.name })) },
              { name: 'resourceType', label: t('downloads.resourceType'), placeholder: 'video' },
              { name: 'minCreditCost', label: t('approvals.minCreditCost'), type: 'number', min: 0 },
              { name: 'minMonthlyCredits', label: t('approvals.minMonthlyCredits'), type: 'number', min: 0 },
              { name: 'approverRoleKey', label: t('approvals.approverRole'), type: 'select', emptyOption: t('common.none'), options: (roles.data ?? []).map((r) => ({ value: r.key, label: roleLabel(r.key) })) },
              { name: 'expiresAfterHours', label: t('approvals.expiresAfterHours'), required: true, type: 'number', min: 1 },
              { name: 'autoApprove', label: t('approvals.autoApprove'), type: 'switch', hint: t('approvals.autoApproveHint') },
              { name: 'enabled', label: t('approvals.enabled'), type: 'switch' },
            ]}
            onCancel={() => setEditing(null)}
            onSubmit={async (v) => {
              if (current) await api.patch(`/approvals/rules/${current.id}`, v);
              else await api.post('/approvals/rules', v);
              invalidate('/approvals/rules');
              setEditing(null);
            }}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null); }} title={t('approvals.deleteRuleTitle', { name: deleting?.name ?? '' })} destructive confirmLabel={t('common.delete')} loading={remove.isPending} onConfirm={() => { if (deleting) remove.mutate(deleting.id); }} />
    </div>
  );
}
