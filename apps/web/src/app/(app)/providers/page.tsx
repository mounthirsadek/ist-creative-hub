'use client';

import { useId, useState } from 'react';
import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useApiQuery, useInvalidate } from '@/lib/query';
import type { ProviderCatalogueItem, ProviderGrant, ProviderPolicy } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge, MockBadge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { AutoForm } from '@/components/ui/auto-form';
import { Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/toggle';
import { Tabs, TabPanel } from '@/components/ui/tabs';
import { Alert, EmptyState, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { useCompanies } from '@/components/layout/company-context';
import { ExternalLink, useDepartments, useDirectory, useProviders } from '@/components/shared';
import { usePolicyAck } from '@/components/policy-ack';
import { CAPABILITY_KEYS, CapabilityCell } from '@/components/capabilities';
import { req } from '@/lib/zod';
import { formatDate, humanize } from '@/lib/format';

const policySchema = z.object({ providerKey: req(), title: req(200).refine((v) => v.length >= 3, 'validation.tooShort'), content: req(20000).refine((v) => v.length >= 10, 'validation.tooShort') });

export default function ProvidersPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const providers = useProviders();
  const canAccess = can('integrations.manage', 'employees.manage');
  const canPolicies = can('integrations.manage', 'licenses.manage', 'audit.view');
  const [tab, setTab] = useState('catalogue');
  return (
    <>
      <PageHeader title={t('nav.providers')} description={t('providers.subtitle')} />
      {providers.error ? <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(providers.error)} onRetry={() => void providers.refetch()} retryLabel={t('common.retry')} /></Card> : !providers.data ? <Card><CardBody className="pt-5"><SkeletonRows /></CardBody></Card> : (
        <Tabs label={t('nav.providers')} value={tab} onValueChange={setTab} tabs={[{ value: 'catalogue', label: t('providers.catalogueTab') }, { value: 'capabilities', label: t('providers.capabilitiesTab') }, { value: 'access', label: t('providers.accessTab'), hidden: !canAccess }, { value: 'policies', label: t('providers.policiesTab'), hidden: !canPolicies }]}>
          <TabPanel value="catalogue"><Catalogue providers={providers.data} /></TabPanel>
          <TabPanel value="capabilities"><CapabilityMatrix providers={providers.data} /></TabPanel>
          {canAccess ? <TabPanel value="access"><Access providers={providers.data} /></TabPanel> : null}
          {canPolicies ? <TabPanel value="policies"><Policies providers={providers.data} /></TabPanel> : null}
        </Tabs>
      )}
    </>
  );
}

function Catalogue({ providers }: { providers: ProviderCatalogueItem[] }) {
  const { t, te } = useI18n();
  const { requestAck } = usePolicyAck();
  if (!providers.length) return <Card><EmptyState title={t('dashboard.noProviders')} /></Card>;
  return (
    <ul className="grid gap-4 xl:grid-cols-3" data-testid="provider-catalogue">
      {providers.map((p) => (
        <li key={p.key}>
          <Card className="flex h-full flex-col" data-testid={`provider-${p.key}`}>
            <CardHeader title={<span className="flex flex-wrap items-center gap-2">{p.name}{p.isMock ? <MockBadge label={t('common.mock')} /> : null}</span>} description={<Badge tone={p.integrationType === 'API' ? 'accent' : 'info'}>{te('integrationType', p.integrationType)}</Badge>} action={<StatusBadge status={p.status} label={te('connectionStatus', p.status)} />} />
            <CardBody className="flex flex-1 flex-col gap-4">
              {p.description ? <p className="text-sm leading-6 text-fg/90">{p.description}</p> : null}
              {p.available ? <Alert tone="success">{t('providers.availableToYou')}</Alert> : <Alert tone="warning" title={t('providers.notAvailable')}>{p.reason ? t(`providers.reasons.${p.reason}`) : null}</Alert>}
              {p.pendingPolicies.length ? <Alert tone="warning" action={<Button size="sm" variant="outline" onClick={() => void requestAck(p.pendingPolicies, p.name)}>{t('resources.reviewPolicy')}</Button>}>{t('resources.policyPendingBody')}</Alert> : null}
              {p.license ? (
                <section>
                  <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-fg"><ShieldCheck aria-hidden className="size-4 text-accent-strong" />{t('resources.license')}</h3>
                  <p className="mt-1 text-[13px] leading-5 text-muted">{p.license.summary}</p>
                  <ExternalLink href={p.license.url} className="mt-1 text-[13px]">{t('resources.licenseTerms')}</ExternalLink>
                </section>
              ) : null}
              {p.restrictions.length ? (
                <section><h3 className="text-[13px] font-semibold text-fg">{t('providers.restrictions')}</h3><ul className="mt-1 list-disc space-y-1 ps-5 text-[13px] leading-5 text-muted">{p.restrictions.map((r) => <li key={r}>{r}</li>)}</ul></section>
              ) : null}
              {p.models.length ? (
                <section><h3 className="text-[13px] font-semibold text-fg">{t('providers.models')}</h3>
                  <ul className="mt-1.5 flex flex-wrap gap-1.5">{p.models.map((m) => <li key={m.key}><Badge title={m.description}>{m.name} · ~{m.estimatedCredits ?? m.defaultCredits}</Badge></li>)}</ul>
                  <p className="mt-1.5 text-xs text-muted">{t('providers.modelCostNote')}</p>
                </section>
              ) : null}
              {p.websiteUrl ? <ExternalLink href={p.websiteUrl} className="mt-auto text-[13px]">{t('providers.website')}</ExternalLink> : null}
            </CardBody>
          </Card>
        </li>
      ))}
    </ul>
  );
}

function CapabilityMatrix({ providers }: { providers: ProviderCatalogueItem[] }) {
  const { t } = useI18n();
  const withCaps = providers.filter((p) => p.capabilities);
  if (!withCaps.length) return <Card><EmptyState title={t('providers.noCapabilities')} description={t('providers.noCapabilitiesHint')} /></Card>;
  return (
    <Card>
      <CardHeader title={t('providers.capabilitiesTab')} description={t('providers.capabilitiesHint')} />
      <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={t('providers.capabilitiesTab')}>
        <table className="w-full min-w-max text-sm" data-testid="capability-matrix">
          <thead><tr className="border-y border-line bg-surface-2/60 text-xs text-muted uppercase">
            <th scope="col" className="h-10 px-4 text-start font-semibold">{t('providers.capability')}</th>
            {withCaps.map((p) => <th key={p.key} scope="col" className="px-4 text-start font-semibold whitespace-nowrap">{p.name}</th>)}
          </tr></thead>
          <tbody>
            {CAPABILITY_KEYS.map((k) => (
              <tr key={k} className="border-b border-line last:border-0">
                <th scope="row" className="px-4 py-2.5 text-start font-medium text-fg">{t(`providers.capabilities.${k}`, undefined, humanize(k))}</th>
                {withCaps.map((p) => <td key={p.key} className="px-4 py-2.5"><CapabilityCell state={p.capabilities?.[k]} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

interface GrantRow { target: 'company' | 'department' | 'user'; id: string; allowed: boolean; allowedModels: string[] }

function Access({ providers }: { providers: ProviderCatalogueItem[] }) {
  const { t } = useI18n();
  const [key, setKey] = useState(providers[0]?.key ?? '');
  const grants = useApiQuery<ProviderGrant[]>(key ? `/providers/${key}/access` : null);
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <div className="w-full sm:w-72"><label htmlFor="access-provider" className="mb-1.5 block text-[13px] font-medium text-fg">{t('common.provider')}</label>
          <Select id="access-provider" value={key} onChange={(e) => setKey(e.target.value)} options={providers.map((p) => ({ value: p.key, label: p.name }))} data-testid="access-provider" /></div>
        <p className="flex-1 basis-64 text-[13px] leading-5 text-muted">{t('providers.accessHint')}</p>
      </Card>
      {grants.error ? <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(grants.error)} onRetry={() => void grants.refetch()} retryLabel={t('common.retry')} /></Card> : !grants.data ? <Card><CardBody className="pt-5"><SkeletonRows rows={3} /></CardBody></Card> : (
        <GrantEditor key={`${key}:${grants.dataUpdatedAt}`} providerKey={key} initial={grants.data} />
      )}
    </div>
  );
}

function GrantEditor({ providerKey, initial }: { providerKey: string; initial: ProviderGrant[] }) {
  const { t } = useI18n();
  const uid = useId();
  const { companies } = useCompanies();
  const departments = useDepartments();
  const directory = useDirectory();
  const [rows, setRows] = useState<GrantRow[]>(initial.map((g) => ({ target: g.userId ? 'user' : g.departmentId ? 'department' : 'company', id: g.userId ?? g.departmentId ?? g.companyId ?? '', allowed: g.allowed, allowedModels: g.allowedModels })));
  const [dirty, setDirty] = useState(false);
  const options = { company: companies.map((c) => ({ value: c.id, label: c.name })), department: departments.options, user: directory.options };
  const update = (i: number, patch: Partial<GrantRow>) => { setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x))); setDirty(true); };
  const save = useApiMutation(
    () => api.put(`/providers/${providerKey}/access`, { grants: rows.filter((r) => r.id).map((r) => ({ [`${r.target}Id`]: r.id, allowed: r.allowed, ...(r.allowedModels.length ? { allowedModels: r.allowedModels } : {}) })) }),
    { invalidate: ['/providers', '/users', '/dashboard'], successMessage: t('providers.accessSaved'), onSuccess: () => setDirty(false) },
  );
  return (
    <Card>
      <CardHeader title={t('providers.grants')} description={t('providers.grantsHint')} action={<Button variant="outline" size="sm" onClick={() => { setRows((r) => [...r, { target: 'company', id: '', allowed: true, allowedModels: [] }]); setDirty(true); }} data-testid="grant-add"><Plus aria-hidden className="size-4" />{t('providers.addGrant')}</Button>} />
      <CardBody>
        {rows.length === 0 ? <EmptyState title={t('providers.noGrants')} description={t('providers.noGrantsHint')} className="py-8" /> : (
          <ul className="space-y-3" data-testid="grant-list">
            {rows.map((r, i) => (
              <li key={i} className="grid items-end gap-3 rounded-xl border border-line p-3 sm:grid-cols-[10rem_1fr_auto_auto]">
                <div><label htmlFor={`${uid}-t-${i}`} className="mb-1 block text-xs text-muted">{t('providers.grantTarget')}</label>
                  <Select id={`${uid}-t-${i}`} value={r.target} onChange={(e) => update(i, { target: e.target.value as GrantRow['target'], id: '' })} options={[{ value: 'company', label: t('common.company') }, { value: 'department', label: t('common.department') }, { value: 'user', label: t('common.employee') }]} /></div>
                <div><label htmlFor={`${uid}-i-${i}`} className="mb-1 block text-xs text-muted">{t('providers.grantFor')}</label>
                  <Select id={`${uid}-i-${i}`} value={r.id} onChange={(e) => update(i, { id: e.target.value })} placeholder={t('providers.select')} options={options[r.target]} /></div>
                <div className="flex h-10 items-center gap-2"><Switch id={`${uid}-a-${i}`} checked={r.allowed} onCheckedChange={(v) => update(i, { allowed: v })} /><label htmlFor={`${uid}-a-${i}`} className="text-sm text-fg">{r.allowed ? t('providers.allowed') : t('providers.denied')}</label></div>
                <Button variant="ghost" size="icon" aria-label={t('providers.removeGrant')} onClick={() => { setRows((x) => x.filter((_, j) => j !== i)); setDirty(true); }}><Trash2 aria-hidden className="size-4" /></Button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex items-center justify-end gap-3">
          {dirty ? <span className="text-[13px] text-warning">{t('common.unsavedChanges')}</span> : null}
          <Button disabled={!dirty || rows.some((r) => !r.id)} loading={save.isPending} onClick={() => save.mutate()} data-testid="grant-save">{t('common.save')}</Button>
        </div>
      </CardBody>
    </Card>
  );
}

function Policies({ providers }: { providers: ProviderCatalogueItem[] }) {
  const { t, locale } = useI18n();
  const { can } = useAuth();
  const manage = can('integrations.manage', 'licenses.manage');
  const q = useApiQuery<ProviderPolicy[]>('/providers/policies');
  const invalidate = useInvalidate();
  const [adding, setAdding] = useState(false);
  if (q.error) return <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /></Card>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="max-w-2xl text-sm leading-6 text-muted">{t('providers.policiesHint')}</p>{manage ? <Button onClick={() => setAdding(true)} data-testid="policy-add"><Plus aria-hidden className="size-4" />{t('providers.newPolicyVersion')}</Button> : null}</div>
      {!q.data ? <Card><CardBody className="pt-5"><SkeletonRows rows={3} /></CardBody></Card> : q.data.length === 0 ? <Card><EmptyState title={t('providers.noPolicies')} /></Card> : (
        <ul className="space-y-3">
          {q.data.map((p) => (
            <li key={p.id}>
              <Card>
                <CardHeader title={p.title} description={`${p.provider.name} · v${p.version} · ${formatDate(p.createdAt, locale)}`} action={<><StatusBadge status={p.isActive ? 'ACTIVE' : 'ARCHIVED'} label={p.isActive ? t('providers.policyActive') : t('providers.policySuperseded')} /><Badge>{t('providers.nAcknowledged', { n: p._count.acknowledgments })}</Badge></>} />
                <CardBody><p className="text-sm leading-6 whitespace-pre-line text-fg/90">{p.content}</p></CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={adding} onOpenChange={setAdding} title={t('providers.newPolicyVersion')} description={t('providers.newPolicyHint')} size="lg">
        <AutoForm schema={policySchema} columns={1} defaultValues={{ providerKey: providers[0]?.key ?? '', title: '', content: '' }} onCancel={() => setAdding(false)}
          fields={[{ name: 'providerKey', label: t('common.provider'), required: true, type: 'select', options: providers.map((p) => ({ value: p.key, label: p.name })) }, { name: 'title', label: t('providers.policyTitle'), required: true }, { name: 'content', label: t('providers.policyContent'), required: true, type: 'textarea', rows: 8 }]}
          onSubmit={async (v) => { await api.post('/providers/policies', v); invalidate('/providers'); setAdding(false); }} />
      </Dialog>
    </div>
  );
}
