'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { Heart, ShieldCheck } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useApiQuery } from '@/lib/query';
import type { Favorite, ResourceDetail } from '@/lib/types';
import { Drawer } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { Field, Select, Textarea } from '@/components/ui/input';
import { DefList, ExternalLink, ProviderName, Thumb, useMyProjects, useProviders } from '@/components/shared';
import { DownloadOutcome, useDownloadRequest } from '@/components/download-flow';
import { usePolicyAck } from '@/components/policy-ack';

const LAST_PROJECT = 'ich.last-project';

export interface ResourceRef { providerKey: string; id: string; type?: string | null; title: string; previewUrl?: string | null; sourceUrl?: string | null }

/** Side panel with licence, restrictions, estimated cost and the download / request action for one resource. */
export function ResourceDetailDrawer({ resource, onClose }: { resource: ResourceRef | null; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Drawer open={resource !== null} onOpenChange={(o) => { if (!o) onClose(); }} title={resource?.title ?? ''} description={t('resources.detailHint')} testId="resource-drawer">
      {resource ? <Body key={`${resource.providerKey}:${resource.id}`} resource={resource} /> : null}
    </Drawer>
  );
}

function Body({ resource }: { resource: ResourceRef }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const uid = useId();
  const detail = useApiQuery<ResourceDetail>(`/resources/${encodeURIComponent(resource.providerKey)}/${encodeURIComponent(resource.id)}`, { type: resource.type ?? undefined });
  const providers = useProviders();
  const provider = providers.data?.find((p) => p.key === resource.providerKey);
  const projects = useMyProjects();
  const { requestAck } = usePolicyAck();
  const [chosenProject, setProjectId] = useState<string | null>(null);
  // The last project used is offered again: most people download several images for the same one.
  const [lastProject] = useState(() => { try { return localStorage.getItem(LAST_PROJECT) ?? ''; } catch { return ''; } });
  const projectId = chosenProject ?? (projects.options.some((o) => o.value === lastProject) ? lastProject : '');
  const [format, setFormat] = useState('');
  const [justification, setJustification] = useState('');
  const dl = useDownloadRequest();
  const d = detail.data;
  const canExecute = can('downloads.execute');
  const canRequest = canExecute || can('downloads.request');

  const favorite = useApiMutation(
    async (on: boolean) => {
      if (on) {
        const preview = d?.previewUrl ?? resource.previewUrl ?? undefined;
        return api.post<Favorite>('/resources/favorites', {
          providerKey: resource.providerKey, resourceId: resource.id, resourceType: d?.type ?? resource.type ?? undefined, title: (d?.title ?? resource.title).slice(0, 300),
          previewUrl: preview && /^(https:\/\/|data:image\/)/.test(preview) ? preview : undefined, sourceUrl: d?.sourceUrl ?? resource.sourceUrl ?? undefined,
        });
      }
      const list = await api.get<Favorite[]>('/resources/favorites');
      const hit = list.find((f) => f.providerKey === resource.providerKey && f.resourceId === resource.id);
      if (hit) await api.delete(`/resources/favorites/${hit.id}`);
      return null;
    },
    { invalidate: ['/resources', '/dashboard'], successMessage: (_d, on) => (on ? t('favorites.added') : t('favorites.removed')) },
  );

  if (detail.error) return <ErrorState title={t('common.loadFailed')} message={errorMessage(detail.error)} onRetry={() => void detail.refetch()} retryLabel={t('common.retry')} />;
  if (!d) return <SkeletonRows rows={6} />;

  const submit = async () => {
    if (provider?.pendingPolicies.length) {
      const ok = await requestAck(provider.pendingPolicies, provider.name);
      if (!ok) return;
    }
    try { localStorage.setItem(LAST_PROJECT, projectId); } catch { /* storage may be blocked */ }
    await dl.submit({ providerKey: d.providerKey, resourceId: d.id, resourceType: d.type, fileFormat: format || undefined, projectId: projectId || undefined, justification: justification.trim() || undefined });
  };

  return (
    <div className="space-y-5">
      <Thumb src={d.previewUrl ?? resource.previewUrl} alt={d.title} className="aspect-video w-full rounded-xl border border-line" />
      <div className="flex flex-wrap items-center gap-2">
        <ProviderName providerKey={d.providerKey} isMock={d.isMock} className="text-sm font-medium text-fg" />
        <Badge>{t(`resources.types.${d.type}`, undefined, d.type)}</Badge>
        {d.premium === true ? <Badge tone="accent">{t('resources.premium')}</Badge> : d.premium === false ? <Badge tone="neutral">{t('resources.free')}</Badge> : null}
        <Button variant={d.favorite ? 'secondary' : 'outline'} size="sm" className="ms-auto" loading={favorite.isPending} aria-pressed={d.favorite} onClick={() => favorite.mutate(!d.favorite)} data-testid="favorite-toggle">
          <Heart aria-hidden className="size-4" fill={d.favorite ? 'currentColor' : 'none'} />{d.favorite ? t('favorites.remove') : t('favorites.add')}
        </Button>
      </div>
      {d.isMock ? <Alert tone="mock" title={t('demo.mockTitle')}>{t('resources.mockNote')}</Alert> : null}
      {dl.result ? (
        <DownloadOutcome result={dl.result} />
      ) : canRequest ? (
        <section className="space-y-4" aria-label={t('resources.requestSection')}>
          {!canExecute ? <Alert tone="info">{t('resources.approvalNote')}</Alert> : null}
          <Field id={`${uid}-project`} label={t('common.project')}>
            <Select id={`${uid}-project`} value={projectId} onChange={(e) => setProjectId(e.target.value)} options={projects.options} placeholder={t('common.noProject')} data-testid="download-project" />
          </Field>
          {d.formats && d.formats.length > 1 ? (
            <Field id={`${uid}-format`} label={t('resources.format')}>
              <Select id={`${uid}-format`} value={format} onChange={(e) => setFormat(e.target.value)} options={d.formats.map((f) => ({ value: f, label: f.toUpperCase() }))} placeholder={t('resources.defaultFormat')} />
            </Field>
          ) : null}
          {!canExecute ? (
            <Field id={`${uid}-why`} label={t('common.justification')} hint={t('resources.justificationHint')}>
              <Textarea id={`${uid}-why`} rows={2} maxLength={1000} value={justification} onChange={(e) => setJustification(e.target.value)} />
            </Field>
          ) : null}
          {dl.error ? (
            <Alert tone="danger">
              {dl.error}
              {dl.errorCode && ['NO_CREDIT_ALLOCATION', 'INSUFFICIENT_CREDITS'].includes(dl.errorCode) && can('credits.manage') ? <Link href="/credits?tab=accounts&add=1" className="mt-1 block font-semibold underline" data-testid="add-credits-link">{t('credits.addCredits')}</Link> : null}
            </Alert>
          ) : null}
          <p className="text-[13px] text-muted">{t('resources.estimatedCost')}: <span data-testid="estimated-credits" className="text-fg">{t('common.nCredits', { n: d.estimatedCredits })} <Badge tone="warning">{t('common.estimated')}</Badge></span>{d.license.attributionRequired === true ? <> · {t('resources.attributionRequired')}</> : null}</p>
          <Button size="lg" onClick={() => void submit()} loading={dl.busy} className="w-full" data-testid="download-submit">{canExecute ? t('resources.download') : t('resources.requestDownload')}</Button>
        </section>
      ) : (
        <Alert tone="info">{t('resources.noDownloadPermission')}</Alert>
      )}

      <details className="group rounded-xl border border-line" data-testid="resource-more">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 text-sm font-medium text-fg"><ShieldCheck aria-hidden className="size-4 text-accent-strong" />{t('resources.moreDetails')}</summary>
        <div className="space-y-4 border-t border-line p-4">
        {d.description ? <p className="text-sm leading-6 text-fg/90">{d.description}</p> : null}
        <DefList items={[
          { label: t('resources.author'), value: d.author, hidden: !d.author },
          { label: t('resources.dimensions'), value: d.width && d.height ? `${d.width} × ${d.height}` : null, hidden: !d.width },
          { label: t('resources.formats'), value: d.formats?.join(', '), hidden: !d.formats?.length },
          { label: t('resources.source'), value: <ExternalLink href={d.sourceUrl}>{t('resources.viewOnProvider')}</ExternalLink> },
        ]} />
        <section className="rounded-xl border border-line p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-fg"><ShieldCheck aria-hidden className="size-4 text-accent-strong" />{t('resources.license')}</h3>
          <p className="mt-1.5 text-sm leading-6 text-fg/90">{d.license.summary}</p>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[13px]">
            <Badge tone="info">{d.license.type}</Badge>
            {d.license.attributionRequired === true ? <Badge tone="warning">{t('resources.attributionRequired')}</Badge> : null}
            <ExternalLink href={d.license.url}>{t('resources.licenseTerms')}</ExternalLink>
          </div>
          {d.restrictions.length ? (
            <ul className="mt-3 list-disc space-y-1 ps-5 text-[13px] leading-5 text-muted">{d.restrictions.map((r) => <li key={r}>{r}</li>)}</ul>
          ) : null}
        </section>
          {d.estimateIsInternal ? <p className="text-xs leading-5 text-muted">{t('resources.estimateInternal')}</p> : null}
        </div>
      </details>
      {dl.duplicateDialog}
    </div>
  );
}
