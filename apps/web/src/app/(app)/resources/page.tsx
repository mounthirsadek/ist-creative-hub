'use client';

import { useId, useState, type FormEvent } from 'react';
import { Clock, Download, ExternalLink as ExternalIcon, Link2, Search, SlidersHorizontal } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { useApiQuery } from '@/lib/query';
import { api, errorMessage } from '@/lib/api';
import type { ResourceSummary, SearchProviderResult, SearchResponse } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button, buttonClass } from '@/components/ui/button';
import { Badge, MockBadge, StatusBadge } from '@/components/ui/badge';
import { Alert, EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/toggle';
import { Pagination } from '@/components/ui/pagination';
import { Dialog } from '@/components/ui/dialog';
import { isSafeHttpUrl, Thumb, useMyProjects, useProviders } from '@/components/shared';
import { ResourceDetailDrawer, type ResourceRef } from '@/components/resource-detail';
import { DownloadOutcome, useDownloadRequest } from '@/components/download-flow';
import { usePolicyAck } from '@/components/policy-ack';
import { cn } from '@/lib/cn';

const TYPES = ['photo', 'vector', 'psd', 'template', 'icon', 'video'];
/** Only one small page is requested at a time, and browsing stops after MAX_PAGES: a better keyword beats page 5,000. */
const PAGE_SIZES = [12, 24, 48];
const MAX_PAGES = 10;
const ORIENTATIONS = ['landscape', 'portrait', 'square', 'panoramic'];

const isLink = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());

interface Criteria { term: string; providers: string[]; type: string; orientation: string; license: string; order: string }

export default function ResourcesPage() {
  const { t } = useI18n();
  const uid = useId();
  const providers = useProviders();
  const { requestAck } = usePolicyAck();
  const [form, setForm] = useState<Criteria>({ term: '', providers: [], type: '', orientation: '', license: '', order: 'relevance' });
  const [criteria, setCriteria] = useState<Criteria | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const [selected, setSelected] = useState<ResourceRef | null>(null);
  const [manualFor, setManualFor] = useState<string | null>(null);
  const [link, setLink] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const usable = (providers.data ?? []).filter((p) => p.available && (p.mode === 'MANUAL' || p.capabilities?.search !== 'unsupported'));
  const search = useApiQuery<SearchResponse>(
    criteria ? '/resources/search' : null,
    criteria ? { term: criteria.term, providers: criteria.providers.join(',') || undefined, type: criteria.type || undefined, orientation: criteria.orientation || undefined, license: criteria.license || undefined, order: criteria.order, page, limit: pageSize } : undefined,
    { placeholderData: (prev) => prev },
  );
  const recent = useApiQuery<{ providerKey: string; id: string; type: string | null; title: string; sourceUrl: string | null; previewUrl: string | null }[]>('/resources/recent');
  const recentItems = (recent.data ?? []).slice(0, 6);

  const run = (c: Criteria) => { if (!c.term.trim()) return; setPage(1); setCriteria({ ...c, term: c.term.trim() }); };
  const onSubmit = (e: FormEvent) => { e.preventDefault(); if (isLink(form.term)) void openLink(form.term); else run(form); };
  /** Opens the item behind an official link: details and download for API providers, the request form for manual ones. */
  const openLink = async (raw: string) => {
    const url = raw.trim();
    if (!url || linkBusy) return;
    setLink(url);
    setLinkBusy(true);
    setLinkError(null);
    try {
      const r = await api.get<{ providerKey: string; id: string; type: string | null; title: string; url: string; workflow: 'API' | 'MANUAL' }>('/resources/resolve', { url });
      if (r.workflow === 'MANUAL') { setManualFor(r.providerKey); return; }
      const p = providers.data?.find((x) => x.key === r.providerKey);
      if (p?.pendingPolicies.length && !(await requestAck(p.pendingPolicies, p.name))) return;
      setSelected({ providerKey: r.providerKey, id: r.id, type: r.type, title: r.title, sourceUrl: r.url });
    } catch (err) {
      setLinkError(errorMessage(err));
    } finally {
      setLinkBusy(false);
    }
  };
  const pending = usable.filter((p) => p.pendingPolicies.length > 0);
  const totalPages = Math.min(MAX_PAGES, Math.max(1, ...(search.data?.results ?? []).map((r) => r.totalPages ?? 1)));

  return (
    <>
      <PageHeader title={t('nav.resources')} description={t('resources.subtitle')} />
      <Card className="mb-6">
        <form onSubmit={onSubmit} role="search" className="p-4 sm:p-5" data-testid="resource-search-form">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <label htmlFor={`${uid}-term`} className="sr-only">{t('resources.searchLabel')}</label>
              <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4.5 -translate-y-1/2 text-muted" />
              <Input id={`${uid}-term`} data-testid="resource-search-input" value={form.term} maxLength={2000} aria-invalid={linkError ? true : undefined} aria-describedby={`${uid}-hint`}
                onChange={(e) => { setForm({ ...form, term: e.target.value }); setLinkError(null); }}
                onPaste={(e) => {
                  // A pasted item link opens straight away; anything else is ordinary text.
                  const text = e.clipboardData.getData('text').trim();
                  if (!isLink(text)) return;
                  e.preventDefault();
                  setForm({ ...form, term: text });
                  void openLink(text);
                }}
                placeholder={t('resources.searchPlaceholder')} className="h-11 ps-10 text-[15px]" />
            </div>
            <Button type="submit" size="lg" disabled={!form.term.trim()} loading={search.isFetching || linkBusy} data-testid="resource-search-submit">{isLink(form.term) ? t('resources.linkOpen') : t('resources.search')}</Button>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {linkError ? <p id={`${uid}-hint`} role="alert" className="flex-1 text-[13px] text-danger" data-testid="resource-link-error">{linkError}</p> : <p id={`${uid}-hint`} className="flex-1 text-[13px] text-muted">{t('resources.linkHint')}</p>}
            <Button type="button" variant="ghost" size="sm" aria-expanded={filtersOpen} aria-controls={`${uid}-filters`} onClick={() => setFiltersOpen((o) => !o)} data-testid="resource-filters-toggle"><SlidersHorizontal aria-hidden className="size-4" />{t('resources.filters')}</Button>
          </div>
          <div id={`${uid}-filters`} hidden={!filtersOpen}>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Field id={`${uid}-type`} label={t('resources.type')}><Select id={`${uid}-type`} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} placeholder={t('common.all')} options={TYPES.map((v) => ({ value: v, label: t(`resources.types.${v}`) }))} /></Field>
            <Field id={`${uid}-orient`} label={t('resources.orientation')}><Select id={`${uid}-orient`} value={form.orientation} onChange={(e) => setForm({ ...form, orientation: e.target.value })} placeholder={t('common.all')} options={ORIENTATIONS.map((v) => ({ value: v, label: t(`resources.orientations.${v}`) }))} /></Field>
            <Field id={`${uid}-lic`} label={t('resources.licenseFilter')}><Select id={`${uid}-lic`} value={form.license} onChange={(e) => setForm({ ...form, license: e.target.value })} placeholder={t('common.all')} options={[{ value: 'free', label: t('resources.free') }, { value: 'premium', label: t('resources.premium') }]} /></Field>
            <Field id={`${uid}-order`} label={t('resources.sortBy')}><Select id={`${uid}-order`} value={form.order} onChange={(e) => setForm({ ...form, order: e.target.value })} options={[{ value: 'relevance', label: t('resources.relevance') }, { value: 'recent', label: t('resources.recent') }]} /></Field>
            <Field id={`${uid}-size`} label={t('resources.perPage')}><Select id={`${uid}-size`} value={String(pageSize)} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))} data-testid="resource-page-size" /></Field>
          </div>
          {usable.length > 1 ? (
            <fieldset className="mt-4">
              <legend className="mb-2 text-[13px] font-medium text-fg">{t('resources.providers')}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {usable.map((p) => {
                  const on = form.providers.length === 0 || form.providers.includes(p.key);
                  return (
                    <div key={p.key} className="flex min-h-6 items-center gap-2">
                      <Checkbox id={`${uid}-p-${p.key}`} checked={on} onCheckedChange={(c) => {
                        const all = usable.map((x) => x.key);
                        const cur = form.providers.length ? form.providers : all;
                        const next = c ? [...new Set([...cur, p.key])] : cur.filter((k) => k !== p.key);
                        setForm({ ...form, providers: next.length === all.length || next.length === 0 ? [] : next });
                      }} />
                      <label htmlFor={`${uid}-p-${p.key}`} className="flex items-center gap-1.5 text-sm text-fg">{p.name}{p.isMock ? <MockBadge label={t('common.mock')} /> : null}</label>
                    </div>
                  );
                })}
              </div>
            </fieldset>
          ) : null}
          </div>
          {recentItems.length ? (
            <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px] text-muted">
              <Clock aria-hidden className="size-4" /><span>{t('resources.recentlyViewed')}</span>
              {recentItems.map((r) => (
                <button key={`${r.providerKey}:${r.id}`} type="button" onClick={() => setSelected({ providerKey: r.providerKey, id: r.id, type: r.type, title: r.title, previewUrl: r.previewUrl, sourceUrl: r.sourceUrl })} className="min-h-6 max-w-56 truncate rounded-full border border-line px-2.5 py-0.5 text-fg hover:bg-surface-2">{r.title}</button>
              ))}
            </div>
          ) : null}
        </form>
      </Card>

      {pending.map((p) => (
        <Alert key={p.key} tone="warning" className="mb-4" title={t('resources.policyPendingTitle', { provider: p.name })} action={<Button size="sm" variant="outline" onClick={() => void requestAck(p.pendingPolicies, p.name)} data-testid={`ack-${p.key}`}>{t('resources.reviewPolicy')}</Button>}>
          {t('resources.policyPendingBody')}
        </Alert>
      ))}

      {providers.data && usable.length === 0 ? (
        <Card><EmptyState icon={Search} title={t('resources.noProvidersTitle')} description={t('resources.noProvidersBody')} /></Card>
      ) : !criteria ? (
        <Card><EmptyState icon={Search} title={t('resources.startTitle')} description={t('resources.startBody')} /></Card>
      ) : search.error ? (
        <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(search.error)} onRetry={() => void search.refetch()} retryLabel={t('common.retry')} /></Card>
      ) : !search.data ? (
        <Card><CardBody className="grid grid-cols-2 gap-4 pt-5 sm:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-[4/3] w-full rounded-xl" />)}</CardBody></Card>
      ) : (
        <div className={cn('space-y-6', search.isPlaceholderData && search.isFetching && 'opacity-60')} aria-busy={search.isFetching} data-testid="search-results">
          {/* Images first; providers that need a manual step come after them. */}
          {[...search.data.results].sort((a, b) => Number(b.status === 'ok') - Number(a.status === 'ok')).map((r) => <ProviderSection key={r.providerKey} result={r} onSelect={setSelected} onManual={() => setManualFor(r.providerKey)} />)}
          {search.data.results.length === 0 ? <Card><EmptyState title={t('common.noResults')} /></Card> : null}
          {totalPages > 1 ? <Pagination page={page} totalPages={totalPages} onPageChange={setPage} /> : null}
        </div>
      )}

      <ResourceDetailDrawer resource={selected} onClose={() => setSelected(null)} />
      <ManualRequestDialog key={manualFor ?? 'closed'} providerKey={manualFor} initialUrl={/^https:\/\/elements\.envato\.com\//i.test(link.trim()) ? link.trim() : ''} onClose={() => setManualFor(null)} />
    </>
  );
}

function ProviderSection({ result, onSelect, onManual }: { result: SearchProviderResult; onSelect: (r: ResourceRef) => void; onManual: () => void }) {
  const { t, locale } = useI18n();
  const { can } = useAuth();
  const count = result.total !== null ? new Intl.NumberFormat(locale).format(result.total) : null;
  return (
    <Card data-testid={`results-${result.providerKey}`} data-status={result.status}>
      <CardHeader
        title={<span className="flex flex-wrap items-center gap-2">{result.providerName}{result.isMock ? <MockBadge label={t('common.mock')} /> : null}</span>}
        description={result.status === 'ok' ? (count !== null ? t('resources.nResults', { shown: result.items.length, n: count }) : undefined) : undefined}
        action={result.status !== 'ok' ? <StatusBadge status={result.status === 'unsupported' ? 'manual' : result.status === 'unavailable' ? 'warning' : 'error'} label={t(`resources.searchStatus.${result.status}`)} /> : undefined}
      />
      <CardBody>
        {result.status === 'unsupported' ? (
          <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-line-strong p-4 sm:flex-row sm:items-center">
            <p className="flex-1 text-sm leading-6 text-fg/90">{result.message ?? t('resources.manualSearchBody')}</p>
            <div className="flex flex-wrap gap-2">
              {isSafeHttpUrl(result.externalSearchUrl) ? (
                <a href={result.externalSearchUrl} target="_blank" rel="noopener noreferrer" className={buttonClass('outline', 'sm')}>{t('resources.searchOn', { provider: result.providerName })}<ExternalIcon aria-hidden className="size-3.5" /><span className="sr-only">{t('common.opensNewTab')}</span></a>
              ) : null}
              {can('downloads.request', 'downloads.execute') ? <Button size="sm" onClick={onManual} data-testid={`manual-request-${result.providerKey}`}><Link2 aria-hidden className="size-4" />{t('resources.requestByUrl')}</Button> : null}
            </div>
          </div>
        ) : result.status !== 'ok' ? (
          <Alert tone={result.status === 'error' ? 'danger' : 'warning'}>{result.message ?? t(`resources.searchStatus.${result.status}`)}</Alert>
        ) : result.items.length === 0 ? (
          <EmptyState title={t('resources.noMatches')} description={t('resources.noMatchesHint')} className="py-8" />
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 2xl:grid-cols-6">
            {result.items.map((item) => <ResourceCard key={item.id} item={item} isMock={result.isMock} onSelect={onSelect} />)}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function ResourceCard({ item, isMock, onSelect }: { item: ResourceSummary; isMock?: boolean; onSelect: (r: ResourceRef) => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  return (
    <li className="min-w-0">
      <button type="button" data-testid="resource-card" onClick={() => onSelect({ providerKey: item.providerKey, id: item.id, type: item.type, title: item.title, previewUrl: item.previewUrl, sourceUrl: item.sourceUrl })} className="group block w-full overflow-hidden rounded-xl border border-line bg-surface text-start transition-shadow hover:shadow-pop">
        <div className="relative">
          <Thumb src={item.previewUrl} alt="" className="aspect-[4/3] w-full" />
          {isMock || item.isMock ? <MockBadge label={t('common.mock')} className="absolute start-2 top-2" /> : null}
        </div>
        <div className="p-2.5">
          <p className="line-clamp-2 min-h-10 text-[13px] leading-5 font-medium text-fg group-hover:underline">{item.title}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Badge>{t(`resources.types.${item.type}`, undefined, item.type)}</Badge>
            {item.premium === true ? <Badge tone="accent">{t('resources.premium')}</Badge> : item.premium === false ? <Badge>{t('resources.free')}</Badge> : null}
          </div>
          {can('downloads.request', 'downloads.execute') ? <span className="mt-2.5 flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-primary text-[13px] font-semibold text-primary-fg"><Download aria-hidden className="size-4" />{t('resources.download')}</span> : null}
        </div>
      </button>
    </li>
  );
}

/** Manual-workflow providers (no public download API): the employee pastes the official resource URL. */
function ManualRequestDialog({ providerKey, initialUrl, onClose }: { providerKey: string | null; initialUrl: string; onClose: () => void }) {
  const { t } = useI18n();
  const uid = useId();
  const providers = useProviders();
  const provider = providers.data?.find((p) => p.key === providerKey);
  const projects = useMyProjects();
  const { requestAck } = usePolicyAck();
  const dl = useDownloadRequest();
  const [url, setUrl] = useState(initialUrl);
  const [projectId, setProjectId] = useState('');
  const [justification, setJustification] = useState('');
  const valid = /^https:\/\/\S+$/.test(url.trim());
  const close = () => { dl.reset(); setUrl(''); setJustification(''); onClose(); };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!providerKey || !valid) return;
    if (provider?.pendingPolicies.length && !(await requestAck(provider.pendingPolicies, provider.name))) return;
    await dl.submit({ providerKey, resourceUrl: url.trim(), projectId: projectId || undefined, justification: justification.trim() || undefined });
  };
  return (
    <Dialog open={providerKey !== null} onOpenChange={(o) => { if (!o) close(); }} title={t('resources.manualTitle', { provider: provider?.name ?? '' })} description={t('resources.manualBody')} testId="manual-request-dialog">
      {dl.result ? (
        <div className="space-y-4"><DownloadOutcome result={dl.result} /><div className="flex justify-end"><Button variant="outline" onClick={close}>{t('common.close')}</Button></div></div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field id={`${uid}-url`} label={t('resources.resourceUrl')} required hint={t('resources.resourceUrlHint')} error={url && !valid ? t('validation.httpsUrl') : undefined}>
            <Input id={`${uid}-url`} type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" aria-invalid={url && !valid ? true : undefined} data-testid="manual-url" />
          </Field>
          <Field id={`${uid}-project`} label={t('common.project')}>
            <Select id={`${uid}-project`} value={projectId} onChange={(e) => setProjectId(e.target.value)} options={projects.options} placeholder={t('common.noProject')} data-testid="manual-project" />
          </Field>
          <Field id={`${uid}-why`} label={t('common.justification')}>
            <Textarea id={`${uid}-why`} rows={2} maxLength={1000} value={justification} onChange={(e) => setJustification(e.target.value)} />
          </Field>
          {dl.error ? <Alert tone="danger">{dl.error}</Alert> : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={close}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={!valid} loading={dl.busy} data-testid="manual-submit">{t('resources.submitRequest')}</Button>
          </div>
        </form>
      )}
      {dl.duplicateDialog}
    </Dialog>
  );
}
