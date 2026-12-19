'use client';

import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Ban, Download, ImagePlus, RotateCcw, Sparkles, X } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, ApiError, errorMessage, newIdempotencyKey } from '@/lib/api';
import { useApiMutation, useInvalidate, usePagedQuery } from '@/lib/query';
import type { Asset, GenerationJob, ModelInfo } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge, MockBadge, StatusBadge } from '@/components/ui/badge';
import { Alert, EmptyState, ErrorState, ProgressBar, SkeletonRows } from '@/components/ui/feedback';
import { Field, Select, Textarea } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { Tabs, TabPanel } from '@/components/ui/tabs';
import { openInNewTab, ProviderName, Thumb, useMyProjects, useProviders } from '@/components/shared';
import { usePolicyAck, PolicyDeclinedError } from '@/components/policy-ack';
import { toast } from '@/components/ui/toast';
import { formatRelative } from '@/lib/format';
import { cn } from '@/lib/cn';

const PERMISSION_FOR: Record<string, string> = {
  TEXT_TO_IMAGE: 'ai.generate_image', IMAGE_TO_IMAGE: 'ai.generate_image', TEXT_TO_VIDEO: 'ai.generate_video', IMAGE_TO_VIDEO: 'ai.generate_video',
  UPSCALE: 'ai.upscale', REMOVE_BACKGROUND: 'ai.upscale', EXPAND: 'ai.upscale', EDIT: 'ai.generate_image', PROMPT_ENHANCE: 'ai.generate_image',
};
const TYPE_ORDER = ['TEXT_TO_IMAGE', 'IMAGE_TO_IMAGE', 'TEXT_TO_VIDEO', 'IMAGE_TO_VIDEO', 'UPSCALE', 'REMOVE_BACKGROUND', 'EXPAND', 'EDIT', 'PROMPT_ENHANCE'];
const NO_PROMPT = new Set(['UPSCALE', 'REMOVE_BACKGROUND']);
const ACTIVE = new Set(['PENDING_APPROVAL', 'QUEUED', 'SUBMITTED', 'PROCESSING']);

interface Tool { providerKey: string; providerName: string; isMock: boolean; model: ModelInfo }

export default function AiWorkspacePage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [view, setView] = useState('mine');
  const canGenerate = can('ai.generate_image', 'ai.generate_video', 'ai.upscale');
  return (
    <>
      <PageHeader title={t('nav.aiWorkspace')} description={t('ai.subtitle')} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        {canGenerate ? <Composer /> : <Card><EmptyState icon={Sparkles} title={t('ai.viewOnlyTitle')} description={t('ai.viewOnlyBody')} /></Card>}
        <div className="min-w-0">
          <Tabs label={t('ai.jobs')} value={view} onValueChange={setView} tabs={[{ value: 'mine', label: t('ai.myJobs') }, { value: 'all', label: t('ai.allJobs'), hidden: !can('ai.view_all') }]}>
            <TabPanel value={view}><JobList key={view} view={view} /></TabPanel>
          </Tabs>
        </div>
      </div>
    </>
  );
}

function Composer() {
  const { t, te } = useI18n();
  const { can } = useAuth();
  const uid = useId();
  const providers = useProviders();
  const projects = useMyProjects();
  const invalidate = useInvalidate();
  const { withPolicyAck, requestAck } = usePolicyAck();

  const tools = useMemo<Tool[]>(() => {
    const out: Tool[] = [];
    for (const p of providers.data ?? []) {
      if (!p.available) continue;
      for (const m of p.models) if (can(PERMISSION_FOR[m.type] ?? 'ai.generate_image')) out.push({ providerKey: p.key, providerName: p.name, isMock: p.isMock, model: m });
    }
    return out;
  }, [providers.data, can]);
  const types = TYPE_ORDER.filter((ty) => tools.some((x) => x.model.type === ty));

  const [type, setType] = useState('');
  const [modelKey, setModelKey] = useState('');
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState('');
  const [resolution, setResolution] = useState('');
  const [numOutputs, setNumOutputs] = useState(1);
  const [projectId, setProjectId] = useState('');
  const [refs, setRefs] = useState<Asset[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const intent = useRef<{ sig: string; key: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const activeType = types.includes(type) ? type : (types[0] ?? '');
  const candidates = tools.filter((x) => x.model.type === activeType);
  const tool = candidates.find((x) => `${x.providerKey}:${x.model.key}` === modelKey) ?? candidates[0];
  const model = tool?.model;
  const needsPrompt = !NO_PROMPT.has(activeType);
  const outputs = Math.min(numOutputs, model?.maxOutputs ?? 1);
  const ratio = model?.aspectRatios?.includes(aspectRatio) ? aspectRatio : '';
  const res = model?.resolutions?.includes(resolution) ? resolution : '';
  const estimate = model ? (model.estimatedCredits ?? model.defaultCredits) * outputs : 0;
  const provider = providers.data?.find((p) => p.key === tool?.providerKey);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('kind', 'REFERENCE_IMAGE');
      form.append('title', file.name.slice(0, 200));
      if (projectId) form.append('projectId', projectId);
      const asset = await api.upload<Asset>('/assets', form);
      setRefs((r) => [...r, asset].slice(0, 4));
    } catch (e) {
      setError(errorMessage(e, t('common.error')));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!tool || !model) return;
    if (needsPrompt && !prompt.trim()) { setError(t('ai.promptRequired')); return; }
    if (model.requiresReferenceImage && refs.length === 0) { setError(t('ai.referenceRequired')); return; }
    if (provider?.pendingPolicies.length && !(await requestAck(provider.pendingPolicies, provider.name))) return;
    const body = {
      providerKey: tool.providerKey, type: activeType, model: model.key, prompt: prompt.trim() || undefined, projectId: projectId || undefined,
      aspectRatio: ratio || undefined, resolution: res || undefined, numOutputs: outputs, referenceAssetIds: refs.length ? refs.map((r) => r.id) : undefined,
    };
    const sig = JSON.stringify(body);
    if (intent.current?.sig !== sig) intent.current = { sig, key: newIdempotencyKey() };
    const key = intent.current.key;
    setBusy(true);
    setError(null);
    try {
      const res2 = await withPolicyAck(() => api.post<{ job: GenerationJob; replayed: boolean }>('/generations', body, { idempotencyKey: key }));
      intent.current = null;
      toast.success(res2.job.status === 'PENDING_APPROVAL' ? t('ai.sentForApproval') : t('ai.queued'));
      setRefs([]);
      invalidate('/generations', '/credits', '/dashboard', '/approvals');
    } catch (err) {
      if (err instanceof PolicyDeclinedError) return;
      setError(err instanceof ApiError && err.code === 'PROJECT_REQUIRED' ? t('ai.projectRequired') : errorMessage(err, t('common.error')));
    } finally {
      setBusy(false);
    }
  };

  if (providers.isLoading) return <Card><CardBody className="pt-5"><SkeletonRows rows={6} /></CardBody></Card>;
  if (providers.error) return <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(providers.error)} onRetry={() => void providers.refetch()} retryLabel={t('common.retry')} /></Card>;
  if (!tools.length) return <Card><EmptyState icon={Sparkles} title={t('ai.noToolsTitle')} description={t('ai.noToolsBody')} /></Card>;

  return (
    <Card className="self-start">
      <CardHeader title={t('ai.newJob')} description={t('ai.newJobHint')} action={tool?.isMock ? <MockBadge label={t('common.mock')} /> : undefined} />
      <CardBody>
        <form onSubmit={submit} className="space-y-4" noValidate data-testid="ai-form">
          <Field id={`${uid}-type`} label={t('ai.tool')}>
            <Select id={`${uid}-type`} value={activeType} onChange={(e) => { setType(e.target.value); setModelKey(''); }} options={types.map((ty) => ({ value: ty, label: te('generationType', ty) }))} data-testid="ai-type" />
          </Field>
          <Field id={`${uid}-model`} label={t('ai.model')} hint={model?.description}>
            <Select id={`${uid}-model`} value={tool ? `${tool.providerKey}:${tool.model.key}` : ''} onChange={(e) => setModelKey(e.target.value)} options={candidates.map((c) => ({ value: `${c.providerKey}:${c.model.key}`, label: `${c.model.name} · ${c.providerName}` }))} data-testid="ai-model" />
          </Field>
          {model && !model.docsVerified ? <Alert tone="warning">{t('ai.unverifiedModel')}</Alert> : null}
          {needsPrompt ? (
            <Field id={`${uid}-prompt`} label={t('ai.prompt')} required hint={t('ai.promptHint')}>
              <Textarea id={`${uid}-prompt`} rows={4} maxLength={4000} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t('ai.promptPlaceholder')} data-testid="ai-prompt" />
            </Field>
          ) : null}
          {model?.requiresReferenceImage || refs.length ? (
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-fg">{t('ai.referenceImages')}{model?.requiresReferenceImage ? <span aria-hidden className="ms-0.5 text-danger">*</span> : null}</p>
              <ul className="flex flex-wrap gap-2">
                {refs.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 rounded-lg border border-line bg-surface-2 py-1 ps-2.5 pe-1 text-[13px] text-fg">
                    <span className="max-w-40 truncate">{r.title}</span>
                    <button type="button" aria-label={t('ai.removeReference', { name: r.title })} onClick={() => setRefs((x) => x.filter((a) => a.id !== r.id))} className="grid size-6 place-items-center rounded-md hover:bg-surface-3"><X aria-hidden className="size-3.5" /></button>
                  </li>
                ))}
                {refs.length < 4 ? (
                  <li>
                    <input ref={fileRef} id={`${uid}-file`} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => void upload(e.target.files?.[0])} data-testid="ai-reference-input" />
                    <Button variant="outline" size="sm" loading={uploading} onClick={() => fileRef.current?.click()}><ImagePlus aria-hidden className="size-4" />{t('ai.uploadReference')}</Button>
                  </li>
                ) : null}
              </ul>
              <p className="mt-1.5 text-xs leading-5 text-muted">{t('ai.referenceHint')}</p>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            {model?.aspectRatios?.length ? (
              <Field id={`${uid}-ratio`} label={t('ai.aspectRatio')}><Select id={`${uid}-ratio`} value={ratio} onChange={(e) => setAspectRatio(e.target.value)} placeholder={t('ai.default')} options={model.aspectRatios.map((v) => ({ value: v, label: v }))} /></Field>
            ) : null}
            {model?.resolutions?.length ? (
              <Field id={`${uid}-res`} label={t('ai.resolution')}><Select id={`${uid}-res`} value={res} onChange={(e) => setResolution(e.target.value)} placeholder={t('ai.default')} options={model.resolutions.map((v) => ({ value: v, label: v }))} /></Field>
            ) : null}
            {model && model.maxOutputs > 1 ? (
              <Field id={`${uid}-n`} label={t('ai.outputs')}><Select id={`${uid}-n`} value={String(outputs)} onChange={(e) => setNumOutputs(Number(e.target.value))} options={Array.from({ length: model.maxOutputs }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} data-testid="ai-outputs" /></Field>
            ) : null}
          </div>
          <Field id={`${uid}-project`} label={t('common.project')} hint={t('ai.projectHint')}>
            <Select id={`${uid}-project`} value={projectId} onChange={(e) => setProjectId(e.target.value)} options={projects.options} placeholder={t('common.noProject')} data-testid="ai-project" />
          </Field>
          <div className="flex items-center justify-between rounded-xl bg-surface-2 px-4 py-3 text-sm">
            <span className="text-muted">{t('ai.estimatedCost')}</span>
            <span className="flex items-center gap-2 font-semibold text-fg" data-testid="ai-estimate"><span className="tabular">{t('common.nCredits', { n: estimate })}</span><Badge tone="warning">{t('common.estimated')}</Badge></span>
          </div>
          {tool?.isMock ? <Alert tone="mock">{t('ai.mockNote')}</Alert> : null}
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Button type="submit" className="w-full" size="lg" loading={busy} data-testid="ai-submit"><Sparkles aria-hidden className="size-4" />{t('ai.generate')}</Button>
        </form>
      </CardBody>
    </Card>
  );
}

function JobList({ view }: { view: string }) {
  const { t, te } = useI18n();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const isRunning = (jobs: GenerationJob[] | undefined) => (jobs ?? []).some((j) => ACTIVE.has(j.status) && j.status !== 'PENDING_APPROVAL');
  const query = usePagedQuery<GenerationJob>('/generations', { page, pageSize: 10, status: status || undefined, view: view === 'all' ? 'all' : undefined }, { refetchInterval: (q) => (isRunning(q.state.data?.data) ? 2500 : false) });
  const polling = isRunning(query.data?.data);

  return (
    <div className="space-y-4" data-testid="ai-jobs">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label={t('common.status')} className="sm:w-56" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} placeholder={t('common.allStatuses')} options={['PENDING_APPROVAL', 'QUEUED', 'SUBMITTED', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED', 'REJECTED'].map((s) => ({ value: s, label: te('generationStatus', s) }))} />
        <p className="text-[13px] text-muted" aria-live="polite">{polling ? t('ai.autoRefreshing') : ''}</p>
      </div>
      {query.error ? (
        <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(query.error)} onRetry={() => void query.refetch()} retryLabel={t('common.retry')} /></Card>
      ) : query.isLoading ? (
        <Card><CardBody className="pt-5"><SkeletonRows /></CardBody></Card>
      ) : !query.data?.data.length ? (
        <Card><EmptyState icon={Sparkles} title={t('ai.emptyTitle')} description={t('ai.emptyBody')} /></Card>
      ) : (
        <>
          <ul className="space-y-4">{query.data.data.map((job) => <JobCard key={job.id} job={job} showUser={view === 'all'} />)}</ul>
          <Pagination page={page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} pageSize={10} onPageChange={setPage} />
        </>
      )}
    </div>
  );
}

function JobCard({ job, showUser }: { job: GenerationJob; showUser: boolean }) {
  const { t, te, locale } = useI18n();
  const { user } = useAuth();
  const mine = job.userId === user?.id;
  const inv = ['/generations', '/credits', '/dashboard', '/approvals'];
  const cancel = useApiMutation(() => api.post(`/generations/${job.id}/cancel`), { invalidate: inv, successMessage: t('ai.cancelled') });
  const retryKey = useRef(newIdempotencyKey());
  const retry = useApiMutation(() => api.post(`/generations/${job.id}/retry`, {}, { idempotencyKey: retryKey.current }), { invalidate: inv, successMessage: t('ai.retried'), onSuccess: () => { retryKey.current = newIdempotencyKey(); } });
  const download = useApiMutation(async (assetId: string) => { const r = await api.get<{ url: string }>(`/assets/${assetId}/download`); openInNewTab(r.url); });
  const active = ACTIVE.has(job.status);

  return (
    <li>
      <Card data-testid="ai-job" data-status={job.status} className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-60">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={job.status} label={te('generationStatus', job.status)} />
              <Badge>{te('generationType', job.type)}</Badge>
              {job.isMock ? <MockBadge label={t('common.mock')} /> : null}
            </div>
            <p className={cn('mt-2 text-sm leading-6 break-words text-fg', !job.prompt && 'text-muted')}>{job.prompt ?? t('ai.noPrompt')}</p>
            <p className="mt-1 flex flex-wrap gap-x-3 text-xs leading-5 text-muted">
              <ProviderName providerKey={job.providerKey} isMock={false} /><span>{job.model}</span>
              {job.aspectRatio ? <span>{job.aspectRatio}</span> : null}{job.resolution ? <span>{job.resolution}</span> : null}
              {showUser && job.userName ? <span>{job.userName}</span> : null}
              <time dateTime={job.createdAt}>{formatRelative(job.createdAt, locale)}</time>
            </p>
          </div>
          <div className="text-end text-[13px]">
            <p className="tabular font-semibold text-fg">{t('common.nCredits', { n: job.actualCredits ?? job.estimatedCredits })}</p>
            {job.actualCredits === null ? <p className="text-xs text-muted">{t('common.estimated')}</p> : null}
          </div>
        </div>
        {active && job.status !== 'PENDING_APPROVAL' ? <ProgressBar className="mt-3" value={job.progress} indeterminate={job.progress <= 0} label={t('ai.progress')} /> : null}
        {job.status === 'PENDING_APPROVAL' ? <p className="mt-3 text-[13px] text-muted">{t('ai.awaitingApproval')} {job.approvalRequestId ? <Link href={`/approvals?id=${job.approvalRequestId}`} className="font-medium text-accent-strong hover:underline">{t('ai.viewApproval')}</Link> : null}</p> : null}
        {job.error ? <Alert tone="danger" className="mt-3">{job.error}</Alert> : null}
        {job.outputs.length ? (
          <ul className="mt-4 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-3" data-testid="ai-outputs-grid">
            {job.outputs.map((o) => (
              <li key={o.id} className="min-w-0">
                {o.text ? <p className="rounded-lg border border-line bg-surface-2 p-3 text-[13px] leading-5 whitespace-pre-wrap text-fg">{o.text}</p> : (
                  <div className="relative">
                    <Thumb src={o.mimeType?.startsWith('image/') ? o.previewUrl : null} alt={t('ai.outputAlt', { n: o.index + 1 })} className="aspect-square rounded-lg border border-line" />
                    </div>
                )}
                {!o.text && job.isMock ? <div className="mt-1.5"><MockBadge label={t('common.mock')} /></div> : null}
                                {o.assetId ? <Button variant="ghost" size="sm" className="mt-1 w-full" onClick={() => download.mutate(o.assetId!)}><Download aria-hidden className="size-3.5" />{t('common.download')}</Button> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {mine && (['PENDING_APPROVAL', 'QUEUED'].includes(job.status) || job.status === 'FAILED') ? (
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            {job.status === 'FAILED' ? <Button variant="outline" size="sm" loading={retry.isPending} onClick={() => retry.mutate()}><RotateCcw aria-hidden className="size-4" />{t('ai.retry')}</Button> : <Button variant="outline" size="sm" loading={cancel.isPending} onClick={() => cancel.mutate()}><Ban aria-hidden className="size-4" />{t('common.cancel')}</Button>}
          </div>
        ) : null}
        {job.status === 'COMPLETED' && job.outputs.some((o) => o.assetId) ? <p className="mt-3 text-xs text-muted">{t('ai.savedToLibrary')} <Link href="/assets?kind=AI_OUTPUT" className="font-medium text-accent-strong hover:underline">{t('nav.assets')}</Link></p> : null}
      </Card>
    </li>
  );
}
