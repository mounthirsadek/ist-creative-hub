'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { Download, FileText, Images, Pencil, Trash2, Upload } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useInvalidate, usePagedQuery } from '@/lib/query';
import { useTableState, useUrlParam } from '@/lib/hooks';
import type { Asset } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SearchInput } from '@/components/ui/data-table';
import { Dialog } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { RowMenu } from '@/components/ui/menu';
import { AutoForm } from '@/components/ui/auto-form';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Alert, EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { Pagination } from '@/components/ui/pagination';
import { useCompanies } from '@/components/layout/company-context';
import { openInNewTab, ProviderName, Thumb, useAllProjects, useProviders } from '@/components/shared';
import { opt, optNullable, req } from '@/lib/zod';
import { formatBytes, formatDate } from '@/lib/format';

const KINDS = ['COMPANY_OWNED', 'BRAND_LOGO', 'INTERNAL_MATERIAL', 'AI_OUTPUT', 'PROJECT_FILE', 'LICENSE_CERTIFICATE', 'REFERENCE_IMAGE', 'THIRD_PARTY_SOURCE'];
const UPLOAD_KINDS = KINDS.filter((k) => k !== 'AI_OUTPUT');
const editSchema = z.object({ title: req(200), description: opt(2000), projectId: optNullable(), tags: z.string().max(400) });
const parseTags = (s: string) => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 20);

export default function AssetsPage() {
  const { t, te, locale } = useI18n();
  const { can } = useAuth();
  const manage = can('assets.manage');
  const table = useTableState({ pageSize: 24 });
  const { companyId } = useCompanies();
  const [kindParam, setKind] = useUrlParam('kind');
  const kind = kindParam && KINDS.includes(kindParam) ? kindParam : '';
  const [projectId, setProjectId] = useState('');
  const projects = useAllProjects(companyId);
  const query = usePagedQuery<Asset>('/assets', { ...table.params, kind: kind || undefined, companyId: companyId ?? undefined, projectId: projectId || undefined });
  const invalidate = useInvalidate();
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState<Asset | null>(null);
  const [deleting, setDeleting] = useState<Asset | null>(null);
  const download = useApiMutation(async (id: string) => { const r = await api.get<{ url: string }>(`/assets/${id}/download`); openInNewTab(r.url); });
  const remove = useApiMutation((id: string) => api.delete(`/assets/${id}`), { invalidate: ['/assets'], successMessage: t('assets.deleted'), onSuccess: () => setDeleting(null) });

  return (
    <>
      <PageHeader title={t('nav.assets')} description={t('assets.subtitle')} actions={manage ? <Button onClick={() => setUploading(true)} data-testid="upload-button"><Upload aria-hidden className="size-4" />{t('assets.upload')}</Button> : undefined} />
      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <SearchInput value={table.q} onChange={table.setQ} label={t('assets.search')} />
        <Select aria-label={t('assets.kind')} className="sm:w-56" value={kind} onChange={(e) => { setKind(e.target.value || null); table.resetPage(); }} placeholder={t('assets.allKinds')} options={KINDS.map((k) => ({ value: k, label: te('assetKind', k) }))} data-testid="asset-kind-filter" />
        <Select aria-label={t('common.project')} className="sm:w-64" value={projectId} onChange={(e) => { setProjectId(e.target.value); table.resetPage(); }} placeholder={t('common.allProjects')} options={projects.options} />
      </Card>
      {query.error ? <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(query.error)} onRetry={() => void query.refetch()} retryLabel={t('common.retry')} /></Card> : query.isLoading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-[4/3] w-full rounded-xl" />)}</div>
      ) : !query.data?.data.length ? (
        <Card><EmptyState icon={Images} title={t('assets.empty')} description={t('assets.emptyHint')} action={manage ? <Button onClick={() => setUploading(true)}>{t('assets.upload')}</Button> : undefined} /></Card>
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" data-testid="asset-grid">
            {query.data.data.map((a) => (
              <li key={a.id}>
                <Card className="flex h-full flex-col overflow-hidden" data-testid="asset-card">
                  {a.previewUrl ? <Thumb src={a.previewUrl} alt={a.title} className="aspect-[16/10] w-full" /> : <div className="grid aspect-[16/10] w-full place-items-center bg-surface-2 text-muted"><FileText aria-hidden className="size-8" /></div>}
                  <div className="flex flex-1 flex-col p-3.5">
                    <div className="flex items-start gap-2">
                      <p className="min-w-0 flex-1 text-sm font-medium break-words text-fg">{a.title}</p>
                      <RowMenu label={t('common.actions')} actions={[
                        { key: 'download', label: t('common.download'), icon: Download, onSelect: () => download.mutate(a.id) },
                        { key: 'edit', label: t('common.edit'), icon: Pencil, hidden: !manage, onSelect: () => setEditing(a) },
                        { key: 'delete', label: t('common.delete'), icon: Trash2, destructive: true, hidden: !manage, onSelect: () => setDeleting(a) },
                      ]} />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Badge tone={a.kind === 'AI_OUTPUT' ? 'accent' : a.kind === 'THIRD_PARTY_SOURCE' ? 'warning' : 'neutral'}>{te('assetKind', a.kind)}</Badge>
                      {a.scanStatus !== 'CLEAN' ? <StatusBadge status={a.scanStatus} label={te('scanStatus', a.scanStatus)} /> : null}
                      {a.tags.slice(0, 3).map((tag) => <Badge key={tag} tone="info">{tag}</Badge>)}
                    </div>
                    <p className="mt-auto pt-2 text-xs leading-5 text-muted">{a.fileName} · {formatBytes(a.sizeBytes, locale)} · {formatDate(a.createdAt, locale)}{a.providerKey ? <> · <ProviderName providerKey={a.providerKey} isMock={false} /></> : null}</p>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          <Pagination className="mt-5" page={table.page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} pageSize={table.pageSize} onPageChange={table.setPage} />
        </>
      )}

      <Dialog open={uploading} onOpenChange={setUploading} title={t('assets.upload')} description={t('assets.uploadHint')} size="lg" testId="upload-dialog">
        {uploading ? <UploadForm onDone={() => { invalidate('/assets'); setUploading(false); }} onCancel={() => setUploading(false)} /> : null}
      </Dialog>
      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={t('assets.edit')}>
        {editing ? <AutoForm key={editing.id} schema={editSchema} columns={1} defaultValues={{ title: editing.title, description: editing.description ?? '', projectId: editing.projectId ?? '', tags: editing.tags.join(', ') }} onCancel={() => setEditing(null)}
          fields={[{ name: 'title', label: t('assets.title'), required: true }, { name: 'description', label: t('common.description'), type: 'textarea' }, { name: 'projectId', label: t('common.project'), type: 'select', options: projects.options, emptyOption: t('common.noProject') }, { name: 'tags', label: t('assets.tags'), hint: t('assets.tagsHint') }]}
          onSubmit={async (v) => { await api.patch(`/assets/${editing.id}`, { title: v.title, description: v.description ?? '', projectId: v.projectId, tags: parseTags(v.tags) }); invalidate('/assets'); setEditing(null); }} /> : null}
      </Dialog>
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null); }} title={t('assets.deleteTitle', { name: deleting?.title ?? '' })} description={t('assets.deleteBody')} destructive confirmLabel={t('common.delete')} loading={remove.isPending} onConfirm={() => { if (deleting) remove.mutate(deleting.id); }} />
    </>
  );
}

function UploadForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { t, te, locale } = useI18n();
  const uid = useId();
  const { companies, companyId } = useCompanies();
  const [company, setCompany] = useState(companyId ?? '');
  const projects = useAllProjects(company || undefined);
  const providers = useProviders();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState('COMPANY_OWNED');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [projectId, setProjectId] = useState('');
  const [tags, setTags] = useState('');
  const [providerKey, setProviderKey] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const thirdParty = kind === 'THIRD_PARTY_SOURCE';
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) { setError(t('assets.fileRequired')); return; }
    if (!title.trim()) { setError(t('validation.required')); return; }
    if (sourceUrl && !/^https:\/\/\S+$/.test(sourceUrl)) { setError(t('validation.httpsUrl')); return; }
    if (thirdParty && (!providerKey || !projectId)) { setError(t('assets.thirdPartyRequired')); return; }
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('kind', kind);
      form.append('title', title.trim());
      if (description.trim()) form.append('description', description.trim());
      if (company) form.append('companyId', company);
      if (projectId) form.append('projectId', projectId);
      if (parseTags(tags).length) form.append('tags', parseTags(tags).join(','));
      if (providerKey) form.append('providerKey', providerKey);
      if (sourceUrl) form.append('sourceUrl', sourceUrl);
      await api.upload('/assets', form);
      onDone();
    } catch (err) {
      setError(errorMessage(err, t('common.error')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Field id={`${uid}-file`} label={t('assets.file')} required hint={file ? `${file.name} · ${formatBytes(file.size, locale)}` : t('assets.fileHint')}>
        <input ref={fileRef} id={`${uid}-file`} type="file" data-testid="asset-file" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, '').slice(0, 200)); }}
          className="block w-full rounded-lg border border-line-strong bg-surface text-sm text-fg file:me-3 file:h-10 file:border-0 file:bg-surface-2 file:px-4 file:text-sm file:font-medium file:text-fg" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${uid}-title`} label={t('assets.title')} required><Input id={`${uid}-title`} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} data-testid="asset-title" /></Field>
        <Field id={`${uid}-kind`} label={t('assets.kind')} required><Select id={`${uid}-kind`} value={kind} onChange={(e) => setKind(e.target.value)} options={UPLOAD_KINDS.map((k) => ({ value: k, label: te('assetKind', k) }))} /></Field>
        {companies.length > 1 ? <Field id={`${uid}-co`} label={t('common.company')}><Select id={`${uid}-co`} value={company} onChange={(e) => { setCompany(e.target.value); setProjectId(''); }} placeholder={t('assets.myCompany')} options={companies.map((c) => ({ value: c.id, label: c.name }))} /></Field> : null}
        <Field id={`${uid}-project`} label={t('common.project')} required={thirdParty}><Select id={`${uid}-project`} value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder={t('common.noProject')} options={projects.options} /></Field>
        <Field id={`${uid}-tags`} label={t('assets.tags')} hint={t('assets.tagsHint')} className="sm:col-span-2"><Input id={`${uid}-tags`} value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
        <Field id={`${uid}-desc`} label={t('common.description')} className="sm:col-span-2"><Textarea id={`${uid}-desc`} rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      </div>
      {thirdParty ? (
        <div className="space-y-4 rounded-xl border border-warning/30 bg-warning-soft p-4">
          <p className="text-sm leading-6 text-fg">{t('assets.thirdPartyNote')}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={`${uid}-prov`} label={t('common.provider')} required><Select id={`${uid}-prov`} value={providerKey} onChange={(e) => setProviderKey(e.target.value)} placeholder={t('providers.select')} options={(providers.data ?? []).map((p) => ({ value: p.key, label: p.name }))} /></Field>
            <Field id={`${uid}-src`} label={t('licenses.sourceUrl')}><Input id={`${uid}-src`} type="url" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://" /></Field>
          </div>
        </div>
      ) : null}
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={onCancel}>{t('common.cancel')}</Button><Button type="submit" loading={busy} data-testid="form-submit"><Upload aria-hidden className="size-4" />{t('assets.upload')}</Button></div>
    </form>
  );
}
