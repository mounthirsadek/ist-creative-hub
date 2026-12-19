'use client';

import Link from 'next/link';
import { ArrowRight, ClipboardCheck, Coins, Download, FolderKanban, Heart, Search, Sparkles } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { useApiQuery } from '@/lib/query';
import type { MyDashboard } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/card';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { MockBadge, StatusBadge } from '@/components/ui/badge';
import { buttonClass } from '@/components/ui/button';
import { Thumb } from '@/components/shared';
import { errorMessage } from '@/lib/api';
import { formatDate, formatNumber, formatRelative } from '@/lib/format';
import { AI_PERMISSIONS } from '@/lib/nav';

export function EmployeeDashboardView() {
  const { t, te, locale } = useI18n();
  const { user, can } = useAuth();
  const { data, isLoading, error, refetch } = useApiQuery<MyDashboard>('/dashboard/me');

  const header = (
    <PageHeader
      title={t('dashboard.welcome', { name: user?.fullName.split(' ')[0] ?? '' })}
      description={t('dashboard.employeeSubtitle')}
      actions={
        <>
          {can('resources.search') ? <Link href="/resources" className={buttonClass('primary')}><Search aria-hidden className="size-4" />{t('dashboard.findResources')}</Link> : null}
          {can(...AI_PERMISSIONS) ? <Link href="/ai-workspace" className={buttonClass('outline')}><Sparkles aria-hidden className="size-4" />{t('nav.aiWorkspace')}</Link> : null}
        </>
      }
    />
  );
  if (error) return <>{header}<Card><ErrorState title={t('common.loadFailed')} message={errorMessage(error)} onRetry={() => void refetch()} retryLabel={t('common.retry')} /></Card></>;

  const limits = data?.limits;
  return (
    <>
      {header}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="employee-stats">
        <StatCard loading={isLoading} icon={Coins} tone="accent" label={t('dashboard.availableCredits')} value={data ? formatNumber(data.credits.effectiveAvailable, locale) : '—'} hint={data && !data.credits.hasAllocation ? t('credits.noAllocation') : t('credits.effectiveHint')} />
        <StatCard loading={isLoading} icon={Download} label={t('dashboard.downloadsThisMonth')} value={limits ? formatNumber(limits.downloadsThisMonth, locale) : '—'} hint={limits ? (limits.monthlyDownloadLimit !== null ? t('dashboard.limitOf', { n: limits.monthlyDownloadLimit }) : t('dashboard.noLimit')) : undefined} />
        <StatCard loading={isLoading} icon={ClipboardCheck} tone={data?.pendingApprovals.length ? 'warning' : 'default'} label={t('dashboard.myPendingRequests')} value={data ? formatNumber(data.pendingApprovals.length, locale) : '—'} hint={data?.approvalsToDecide ? t('dashboard.toDecide', { n: data.approvalsToDecide }) : undefined} />
        <StatCard loading={isLoading} icon={FolderKanban} label={t('dashboard.myProjects')} value={data ? formatNumber(data.projects.length, locale) : '—'} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title={t('dashboard.services')} description={t('dashboard.servicesHint')} />
          <CardBody>
            {isLoading ? <Skeleton className="h-32 w-full" /> : (
              <ul className="grid gap-3 sm:grid-cols-3">
                {data?.services.map((s) => (
                  <li key={s.key} className="flex flex-col rounded-xl border border-line p-4">
                    <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold text-fg">{s.name}</span>{s.isMock ? <MockBadge label={t('common.mock')} /> : null}</div>
                    <p className="mt-1 line-clamp-3 flex-1 text-xs leading-5 text-muted">{s.description}</p>
                    <div className="mt-3"><StatusBadge status={s.available ? 'ACTIVE' : 'DISABLED'} label={s.available ? t('providers.available') : t('providers.notAvailable')} /></div>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('dashboard.myProjects')} action={<Link href="/projects" className="text-[13px] font-medium text-accent-strong hover:underline">{t('common.viewAll')}</Link>} />
          <CardBody>
            {isLoading ? <Skeleton className="h-32 w-full" /> : !data?.projects.length ? <EmptyState icon={FolderKanban} title={t('dashboard.noProjects')} description={t('dashboard.noProjectsHint')} className="py-6" /> : (
              <ul className="divide-y divide-line">
                {data.projects.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <Link href={`/projects?id=${p.id}`} className="block truncate text-sm font-medium text-fg hover:underline">{p.name}</Link>
                      <p className="text-xs text-muted">{p.code}{p.endDate ? ` · ${t('dashboard.due', { date: formatDate(p.endDate, locale) })}` : ''}</p>
                    </div>
                    <StatusBadge status={p.status} label={te('projectStatus', p.status)} />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title={t('dashboard.activeRequests')} description={t('dashboard.activeRequestsHint')} action={<Link href="/downloads" className="text-[13px] font-medium text-accent-strong hover:underline">{t('nav.downloads')}</Link>} />
          <CardBody>
            {isLoading ? <Skeleton className="h-32 w-full" /> : !data?.activeRequests.length ? <EmptyState icon={Download} title={t('dashboard.noActiveRequests')} className="py-6" /> : (
              <ul className="divide-y divide-line">
                {data.activeRequests.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <Link href={`/downloads?id=${r.id}`} className="block truncate text-sm font-medium text-fg hover:underline">{r.resourceTitle}</Link>
                      <p className="text-xs text-muted">{formatRelative(r.createdAt, locale)}</p>
                    </div>
                    <StatusBadge status={r.status} label={te('downloadStatus', r.status)} />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('dashboard.recentDownloads')} action={<Link href="/downloads" className="text-[13px] font-medium text-accent-strong hover:underline">{t('common.viewAll')}</Link>} />
          <CardBody>
            {isLoading ? <Skeleton className="h-32 w-full" /> : !data?.downloadHistory.length ? <EmptyState icon={Download} title={t('dashboard.noDownloads')} description={t('dashboard.noDownloadsHint')} className="py-6" /> : (
              <ul className="divide-y divide-line">
                {data.downloadHistory.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-fg">{r.resourceTitle}</p>
                      <p className="text-xs text-muted">{formatDate(r.completedAt, locale)} · {t('common.nCredits', { n: r.actualCredits ?? r.estimatedCredits })}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title={t('dashboard.recentOutputs')} action={<Link href="/ai-workspace" className="text-[13px] font-medium text-accent-strong hover:underline">{t('nav.aiWorkspace')}</Link>} />
          <CardBody>
            {isLoading ? <Skeleton className="h-28 w-full" /> : !data?.recentOutputs.length ? <EmptyState icon={Sparkles} title={t('dashboard.noOutputs')} className="py-6" /> : (
              <ul className="grid grid-cols-3 gap-3 sm:grid-cols-6 xl:grid-cols-3 2xl:grid-cols-6">
                {data.recentOutputs.map((o) => (
                  <li key={o.id} className="min-w-0">
                    <Thumb src={o.previewUrl} alt={o.prompt ?? o.model} className="aspect-square rounded-lg border border-line" />
                    {o.isMock ? <MockBadge label={t('common.mock')} className="mt-1.5" /> : null}
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('nav.favorites')} action={<Link href="/favorites" className="text-[13px] font-medium text-accent-strong hover:underline">{t('common.viewAll')}</Link>} />
          <CardBody>
            {isLoading ? <Skeleton className="h-28 w-full" /> : !data?.favorites.length ? <EmptyState icon={Heart} title={t('favorites.empty')} className="py-6" /> : (
              <ul className="divide-y divide-line">
                {data.favorites.slice(0, 5).map((f) => (
                  <li key={f.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <Thumb src={f.previewUrl} alt="" className="size-10 shrink-0 rounded-lg" />
                    <span className="min-w-0 flex-1 truncate text-sm text-fg">{f.title}</span>
                    <ArrowRight aria-hidden className="rtl-flip size-4 text-muted" />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}
