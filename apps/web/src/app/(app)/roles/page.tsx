'use client';

import { useId, useMemo, useState, type FormEvent } from 'react';
import { Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { useI18n } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useApiQuery, useInvalidate } from '@/lib/query';
import type { Permission, Role } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Alert, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/toggle';
import { Tabs, TabPanel } from '@/components/ui/tabs';
import { humanize } from '@/lib/format';

const SCOPES = ['ORGANIZATION', 'COMPANY', 'DEPARTMENT', 'SELF'];

export default function RolesPage() {
  const { t, te } = useI18n();
  const roles = useApiQuery<Role[]>('/roles');
  const permissions = useApiQuery<Permission[]>('/permissions');
  const [tab, setTab] = useState('roles');
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Role | null>(null);
  const remove = useApiMutation((id: string) => api.delete(`/roles/${id}`), { invalidate: ['/roles'], successMessage: t('roles.deleted'), onSuccess: () => setDeleting(null) });
  const groups = useMemo(() => {
    const m = new Map<string, Permission[]>();
    for (const p of permissions.data ?? []) m.set(p.category, [...(m.get(p.category) ?? []), p]);
    return [...m.entries()];
  }, [permissions.data]);
  const roleName = (r: Role) => t(`roles.names.${r.key}`, undefined, r.name);
  const error = roles.error ?? permissions.error;

  return (
    <>
      <PageHeader title={t('nav.roles')} description={t('roles.subtitle')} actions={<Button onClick={() => setEditing('new')} data-testid="create-button"><Plus aria-hidden className="size-4" />{t('roles.add')}</Button>} />
      {error ? <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(error)} onRetry={() => { void roles.refetch(); void permissions.refetch(); }} retryLabel={t('common.retry')} /></Card> : !roles.data || !permissions.data ? <Card><CardBody className="pt-5"><SkeletonRows /></CardBody></Card> : (
        <Tabs label={t('nav.roles')} value={tab} onValueChange={setTab} tabs={[{ value: 'roles', label: t('roles.rolesTab'), count: roles.data.length }, { value: 'matrix', label: t('roles.matrixTab') }]}>
          <TabPanel value="roles">
            <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3" data-testid="roles-grid">
              {roles.data.map((r) => (
                <li key={r.id}>
                  <Card className="flex h-full flex-col">
                    <CardHeader title={<span className="flex flex-wrap items-center gap-2">{roleName(r)}{r.isSystem ? <Badge tone="info"><Lock aria-hidden className="me-1 inline size-3" />{t('roles.system')}</Badge> : null}</span>} description={r.description ?? undefined} />
                    <CardBody className="mt-auto">
                      <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
                        <Badge tone="accent">{te('scope', r.scope)}</Badge>
                        <span>{t('roles.nPermissions', { n: r.permissions.length })}</span><span>·</span><span>{t('roles.nUsers', { n: r.userCount })}</span>
                      </div>
                      <div className="mt-3 flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => setEditing(r)} disabled={r.key === 'super_admin'}><Pencil aria-hidden className="size-4" />{t('common.edit')}</Button>
                        {!r.isSystem ? <Button size="sm" variant="ghost" onClick={() => setDeleting(r)}><Trash2 aria-hidden className="size-4" />{t('common.delete')}</Button> : null}
                      </div>
                    </CardBody>
                  </Card>
                </li>
              ))}
            </ul>
          </TabPanel>
          <TabPanel value="matrix">
            <Card>
              <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={t('roles.matrixTab')}>
                <table className="w-full min-w-max border-collapse text-[13px]" data-testid="permission-matrix">
                  <caption className="sr-only">{t('roles.matrixTab')}</caption>
                  <thead>
                    <tr className="border-b border-line bg-surface-2/60">
                      <th scope="col" className="sticky start-0 z-10 bg-surface-2 px-4 py-2.5 text-start font-semibold text-fg">{t('roles.permission')}</th>
                      {roles.data.map((r) => <th key={r.id} scope="col" className="max-w-28 px-2 py-2.5 text-center align-bottom text-xs font-semibold whitespace-normal text-fg">{roleName(r)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map(([category, perms]) => (
                      <PermissionGroup key={category} category={category} perms={perms} roles={roles.data!} />
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </TabPanel>
        </Tabs>
      )}
      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={editing && editing !== 'new' ? t('roles.edit') : t('roles.add')} size="xl" testId="role-dialog">
        {editing ? <RoleForm key={editing === 'new' ? 'new' : editing.id} role={editing === 'new' ? null : editing} groups={groups} onDone={() => setEditing(null)} /> : null}
      </Dialog>
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null); }} title={t('roles.deleteTitle', { name: deleting?.name ?? '' })} description={t('roles.deleteBody')} destructive confirmLabel={t('common.delete')} loading={remove.isPending} onConfirm={() => { if (deleting) remove.mutate(deleting.id); }} />
    </>
  );
}

function PermissionGroup({ category, perms, roles }: { category: string; perms: Permission[]; roles: Role[] }) {
  const { t } = useI18n();
  return (
    <>
      <tr className="border-b border-line bg-surface-2/30"><th scope="colgroup" colSpan={roles.length + 1} className="px-4 py-1.5 text-start text-xs font-semibold tracking-wide text-muted uppercase">{t(`roles.categories.${category}`, undefined, humanize(category))}</th></tr>
      {perms.map((p) => (
        <tr key={p.key} className="border-b border-line last:border-0">
          <th scope="row" className="sticky start-0 z-10 bg-surface px-4 py-2 text-start font-normal"><span className="block text-fg">{p.name}</span><span className="block font-mono text-[11px] text-muted">{p.key}</span></th>
          {roles.map((r) => {
            const has = r.permissions.includes(p.key);
            return <td key={r.id} className="px-2 py-2 text-center">{has ? <span className="inline-grid size-5 place-items-center rounded-full bg-success-soft text-success" title={t('roles.granted')}><span aria-hidden>✓</span><span className="sr-only">{t('roles.granted')}</span></span> : <span className="text-muted"><span aria-hidden>–</span><span className="sr-only">{t('roles.notGranted')}</span></span>}</td>;
          })}
        </tr>
      ))}
    </>
  );
}

function RoleForm({ role, groups, onDone }: { role: Role | null; groups: [string, Permission[]][]; onDone: () => void }) {
  const { t, te } = useI18n();
  const uid = useId();
  const invalidate = useInvalidate();
  const [name, setName] = useState(role?.name ?? '');
  const [key, setKey] = useState('');
  const [description, setDescription] = useState(role?.description ?? '');
  const [scope, setScope] = useState(role?.scope ?? 'SELF');
  const [selected, setSelected] = useState<Set<string>>(new Set(role?.permissions ?? []));
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyOk = key === '' || /^[a-z0-9_]{2,50}$/.test(key);
  const nameOk = name.trim().length >= 2 && name.trim().length <= 80;
  const save = useApiMutation(
    async () => {
      const body = { name: name.trim(), description: description.trim() || undefined, scope, permissions: [...selected].sort(), ...(role ? {} : key ? { key } : {}) };
      return role ? api.put(`/roles/${role.id}`, body) : api.post('/roles', body);
    },
    { toastError: false, successMessage: t('roles.saved'), onSuccess: () => { invalidate('/roles'); onDone(); } },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!nameOk || !keyOk) return;
    setError(null);
    save.mutate(undefined, { onError: (err) => setError(errorMessage(err, t('common.error'))) });
  };
  const toggle = (k: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(k); else n.delete(k); return n; });

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {role?.isSystem ? <Alert tone="info">{t('roles.systemNote')}</Alert> : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${uid}-name`} label={t('common.name')} required error={touched && !nameOk ? t('validation.required') : undefined}><Input id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} data-testid="role-name" /></Field>
        {!role ? <Field id={`${uid}-key`} label={t('roles.key')} hint={t('roles.keyHint')} error={!keyOk ? t('validation.roleKey') : undefined}><Input id={`${uid}-key`} value={key} onChange={(e) => setKey(e.target.value)} placeholder="brand_reviewer" /></Field> : null}
        <Field id={`${uid}-scope`} label={t('roles.scope')} hint={t('roles.scopeHint')}><Select id={`${uid}-scope`} value={scope} onChange={(e) => setScope(e.target.value as Role['scope'])} options={SCOPES.map((s) => ({ value: s, label: te('scope', s) }))} /></Field>
        <Field id={`${uid}-desc`} label={t('common.description')} className="sm:col-span-2"><Textarea id={`${uid}-desc`} rows={2} maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-fg">{t('roles.permissions')} <span className="font-normal text-muted">({selected.size})</span></legend>
        <div className="grid gap-4 md:grid-cols-2">
          {groups.map(([category, perms]) => {
            const all = perms.every((p) => selected.has(p.key));
            const some = perms.some((p) => selected.has(p.key));
            return (
              <div key={category} className="rounded-xl border border-line p-3">
                <div className="mb-2 flex items-center gap-2.5 border-b border-line pb-2">
                  <Checkbox id={`${uid}-cat-${category}`} checked={all} indeterminate={!all && some} onCheckedChange={(c) => setSelected((s) => { const n = new Set(s); for (const p of perms) { if (c) n.add(p.key); else n.delete(p.key); } return n; })} />
                  <label htmlFor={`${uid}-cat-${category}`} className="text-xs font-semibold tracking-wide text-muted uppercase">{t(`roles.categories.${category}`, undefined, humanize(category))}</label>
                </div>
                <ul className="space-y-2">
                  {perms.map((p) => (
                    <li key={p.key} className="flex items-start gap-2.5">
                      <Checkbox id={`${uid}-${p.key}`} checked={selected.has(p.key)} onCheckedChange={(c) => toggle(p.key, c)} />
                      <label htmlFor={`${uid}-${p.key}`} className="min-w-0 text-[13px] leading-5 text-fg">{p.name}{p.description ? <span className="block text-xs text-muted">{p.description}</span> : null}</label>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onDone}>{t('common.cancel')}</Button>
        <Button type="submit" loading={save.isPending} data-testid="form-submit">{t('common.save')}</Button>
      </div>
    </form>
  );
}
