'use client';

import { Database, HardDrive, KeyRound, ListChecks, Mail, RefreshCw, Server, ShieldAlert, ShieldCheck, TestTube2, Workflow } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useI18n } from '@/i18n';
import { errorMessage } from '@/lib/api';
import { useApiQuery } from '@/lib/query';
import type { SystemHealth } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Badge, MockBadge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Alert, EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { formatDateTime, formatNumber, humanize } from '@/lib/format';

function Component({ icon: Icon, name, status, label, detail }: { icon: LucideIcon; name: string; status: string; label: string; detail?: string }) {
  return (
    <li className="flex items-start gap-3 rounded-xl border border-line p-3.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg"><Icon aria-hidden className="size-[18px]" /></span>
      <div className="min-w-0 flex-1"><p className="text-sm font-medium text-fg">{name}</p>{detail ? <p className="text-xs leading-5 break-words text-muted">{detail}</p> : null}</div>
      <StatusBadge status={status} label={label} />
    </li>
  );
}

export default function SystemHealthPage() {
  const { t, te, locale } = useI18n();
  const q = useApiQuery<SystemHealth>('/system/health', undefined, { refetchInterval: 30_000 });
  const h = q.data;
  const okLabel = (ok: boolean) => (ok ? t('health.healthy') : t('health.unhealthy'));
  const cfgLabel = (on: boolean) => (on ? t('health.configured') : t('health.notConfigured'));
  const c = h?.components;
  return (
    <>
      <PageHeader title={t('nav.systemHealth')} description={t('health.subtitle')} badge={h ? <StatusBadge status={h.status === 'ok' ? 'ok' : 'degraded'} label={h.status === 'ok' ? t('health.allOperational') : t('health.degraded')} /> : undefined}
        actions={<Button variant="outline" onClick={() => void q.refetch()} loading={q.isFetching} data-testid="health-refresh"><RefreshCw aria-hidden className="size-4" />{t('health.refresh')}</Button>} />
      {q.error ? <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /></Card> : !h || !c ? <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-72 w-full" /><Skeleton className="h-72 w-full" /></div> : (
        <div className="space-y-4">
          <p className="text-[13px] text-muted">{t('health.meta', { version: h.version, env: h.environment, time: formatDateTime(h.serverTime, locale) })}</p>
          {c.queue && c.queue.driver === 'bullmq' && Number(c.queue.waiting) > 0 && Number(c.queue.active) === 0 ? <Alert tone="warning">{t('health.queueStalled', { n: String(c.queue.waiting) })}</Alert> : null}
          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader title={t('health.components')} />
              <CardBody>
                <ul className="grid gap-3 sm:grid-cols-2" data-testid="health-components">
                  <Component icon={Database} name={t('health.database')} status={c.database.ok ? 'ok' : 'error'} label={okLabel(c.database.ok)} detail={c.database.pendingMigrations !== null ? t('health.pendingMigrations', { n: c.database.pendingMigrations }) : undefined} />
                  <Component icon={Server} name="Redis" status={c.redis.ok ? 'ok' : 'error'} label={okLabel(c.redis.ok)} />
                  <Component icon={HardDrive} name={t('health.objectStorage')} status={c.objectStorage.ok ? 'ok' : 'error'} label={okLabel(c.objectStorage.ok)} detail={t('health.driver', { name: c.objectStorage.driver })} />
                  <Component icon={Workflow} name={t('health.queue')} status={c.queue ? 'ok' : 'warning'} label={c.queue ? String(c.queue.driver ?? '—') : t('health.unavailable')} detail={c.queue ? Object.entries(c.queue).filter(([k]) => k !== 'driver').map(([k, v]) => `${humanize(k)}: ${v}`).join(' · ') : undefined} />
                  <Component icon={Mail} name={t('health.email')} status={c.email.configured ? 'ok' : 'warning'} label={cfgLabel(c.email.configured)} detail={c.email.configured ? undefined : t('health.emailHint')} />
                  <Component icon={ShieldAlert} name={t('health.malwareScanner')} status={c.malwareScanner.configured ? 'ok' : c.malwareScanner.required ? 'error' : 'warning'} label={cfgLabel(c.malwareScanner.configured)} detail={c.malwareScanner.required ? t('health.scannerRequired') : t('health.scannerOptional')} />
                  <Component icon={ShieldCheck} name={t('health.sso')} status={c.sso.enabled ? 'ok' : 'info'} label={te('status', c.sso.enabled ? 'ENABLED' : 'DISABLED')} />
                  <Component icon={KeyRound} name={t('health.encryption')} status="ok" label={t('health.keyVersion', { n: c.encryption.currentKeyVersion })} />
                  <Component icon={TestTube2} name={t('health.mockProviders')} status={c.mockProviders.allowed ? 'MOCK' : 'ok'} label={c.mockProviders.allowed ? t('health.allowed') : t('health.notAllowed')} detail={c.mockProviders.allowed ? t('health.mockHint') : undefined} />
                  <Component icon={ListChecks} name={t('health.jobs')} status={h.jobs.stuck > 0 || h.jobs.failed24h > 0 ? 'warning' : 'ok'} label={h.jobs.stuck > 0 ? t('health.stuckN', { n: h.jobs.stuck }) : t('health.healthy')} detail={t('health.failed24h', { n: formatNumber(h.jobs.failed24h, locale) })} />
                </ul>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title={t('dashboard.providerStatus')} description={t('health.providersHint')} />
              <CardBody>
                {h.providers.length === 0 ? <EmptyState title={t('dashboard.noProviders')} className="py-8" /> : (
                  <ul className="divide-y divide-line" data-testid="health-providers">
                    {h.providers.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-3 first:pt-0 last:pb-0">
                        <div className="min-w-0 flex-1 basis-48"><p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">{p.name}{p.mode === 'MOCK' ? <MockBadge label={t('common.mock')} /> : null}</p>
                          <p className="text-xs text-muted">{p.provider} · {t('integrations.lastVerified')}: {p.lastVerifiedAt ? formatDateTime(p.lastVerifiedAt, locale) : t('integrations.never')}</p>
                          {p.lastError ? <p className="text-xs text-danger">{p.lastError}</p> : null}</div>
                        {p.failedCalls24h > 0 ? <Badge tone="danger">{t('health.failedCalls', { n: p.failedCalls24h })}</Badge> : null}
                        {!p.enabled ? <Badge>{te('status', 'DISABLED')}</Badge> : null}
                        <StatusBadge status={p.status} label={te('connectionStatus', p.status)} />
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          </div>
          <Card>
            <CardHeader title={t('health.recentFailures')} description={t('health.recentFailuresHint')} />
            <CardBody>
              {h.recentProviderFailures.length === 0 ? <EmptyState icon={ShieldCheck} title={t('health.noFailures')} className="py-8" /> : (
                <ul className="divide-y divide-line text-[13px]">
                  {h.recentProviderFailures.map((f) => (
                    <li key={f.id} className="flex flex-wrap gap-x-4 gap-y-1 py-2.5"><span className="font-medium text-fg">{f.providerKey ?? '—'}</span><span className="text-muted">{formatDateTime(f.occurredAt, locale)}</span>{f.metadata ? <code dir="ltr" className="basis-full truncate text-xs text-muted">{JSON.stringify(f.metadata)}</code> : null}</li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>
      )}
    </>
  );
}
