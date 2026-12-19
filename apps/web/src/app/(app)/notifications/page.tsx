'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertTriangle, Bell, CheckCheck, CheckCircle2, Info, XCircle } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useApiMutation, usePagedQuery } from '@/lib/query';
import { api, errorMessage } from '@/lib/api';
import type { Notification } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { Pagination } from '@/components/ui/pagination';
import { Tabs, TabPanel } from '@/components/ui/tabs';
import { formatRelative } from '@/lib/format';
import { cn } from '@/lib/cn';

const ICON = { success: CheckCircle2, warning: AlertTriangle, error: XCircle, info: Info } as const;
const TONE = { success: 'text-success bg-success-soft', warning: 'text-warning bg-warning-soft', error: 'text-danger bg-danger-soft', info: 'text-info bg-info-soft' } as const;

export default function NotificationsPage() {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState('all');
  const [page, setPage] = useState(1);
  const query = usePagedQuery<Notification>('/notifications', { page, pageSize: 20, unread: tab === 'unread' ? 'true' : undefined });
  const unread = (query.data as unknown as { unread?: number } | undefined)?.unread ?? 0;
  const markRead = useApiMutation((id: string) => api.post(`/notifications/${id}/read`), { invalidate: ['/notifications'] });
  const markAll = useApiMutation(() => api.post('/notifications/read-all'), { invalidate: ['/notifications'], successMessage: t('notifications.allRead') });

  return (
    <>
      <PageHeader
        title={t('nav.notifications')}
        description={t('notifications.subtitle')}
        actions={<Button variant="outline" onClick={() => markAll.mutate()} loading={markAll.isPending} disabled={!unread} data-testid="mark-all-read"><CheckCheck aria-hidden className="size-4" />{t('notifications.markAllRead')}</Button>}
      />
      <Tabs label={t('nav.notifications')} value={tab} onValueChange={(v) => { setTab(v); setPage(1); }} tabs={[{ value: 'all', label: t('notifications.all') }, { value: 'unread', label: t('notifications.unread'), count: unread }]}>
        <TabPanel value={tab}>
          <Card>
            {query.error ? (
              <ErrorState title={t('common.loadFailed')} message={errorMessage(query.error)} onRetry={() => void query.refetch()} retryLabel={t('common.retry')} />
            ) : query.isLoading ? (
              <SkeletonRows className="p-5" />
            ) : !query.data?.data.length ? (
              <EmptyState icon={Bell} title={tab === 'unread' ? t('notifications.emptyUnread') : t('notifications.empty')} description={t('notifications.emptyHint')} />
            ) : (
              <>
                <ul className="divide-y divide-line" data-testid="notification-list">
                  {query.data.data.map((n) => {
                    const sev = (n.severity in ICON ? n.severity : 'info') as keyof typeof ICON;
                    const Icon = ICON[sev];
                    const internal = n.link && n.link.startsWith('/') && !n.link.startsWith('//');
                    return (
                      <li key={n.id} className={cn('flex items-start gap-3 px-4 py-4 sm:px-5', !n.readAt && 'bg-accent-soft/40')}>
                        <span className={cn('grid size-9 shrink-0 place-items-center rounded-xl', TONE[sev])}><Icon aria-hidden className="size-[18px]" /></span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold break-words text-fg">{n.title}{!n.readAt ? <span className="sr-only"> ({t('notifications.unread')})</span> : null}</p>
                          {n.body ? <p className="mt-0.5 text-sm leading-6 break-words text-muted">{n.body}</p> : null}
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                            <time dateTime={n.createdAt}>{formatRelative(n.createdAt, locale)}</time>
                            {internal ? <Link href={n.link!} onClick={() => { if (!n.readAt) markRead.mutate(n.id); }} className="font-medium text-accent-strong hover:underline">{t('notifications.open')}</Link> : null}
                          </div>
                        </div>
                        {!n.readAt ? <Button variant="ghost" size="sm" onClick={() => markRead.mutate(n.id)}>{t('notifications.markRead')}</Button> : null}
                      </li>
                    );
                  })}
                </ul>
                <div className="border-t border-line px-4 py-3"><Pagination page={page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} pageSize={20} onPageChange={setPage} /></div>
              </>
            )}
          </Card>
        </TabPanel>
      </Tabs>
    </>
  );
}
